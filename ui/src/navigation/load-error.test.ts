import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouteLocationNormalized } from "vue-router";
import { forgetReload, handleLoadError, isLoadError } from "./load-error";

const to = (fullPath: string) => ({ fullPath }) as RouteLocationNormalized;

const assign = vi.fn();
const fetchMock = vi.fn();

beforeEach(() => {
  sessionStorage.clear();
  assign.mockReset();
  fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(window.location, "assign").mockImplementation(assign);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("isLoadError", () => {
  it.each([
    "Failed to fetch dynamically imported module: https://x/assets/Billing.page-1.js",
    "error loading dynamically imported module: https://x/assets/Billing.page-1.js",
    "Importing a module script failed.",
    "Unable to preload CSS for /assets/ui-1.css",
  ])("knows a missing page file: %s", (message) => {
    expect(isLoadError(new TypeError(message))).toBe(true);
  });

  it("leaves other errors alone", () => {
    expect(isLoadError(new Error("Cannot read properties of null"))).toBe(
      false,
    );
    expect(isLoadError("Failed to fetch dynamically imported module")).toBe(
      false,
    );
  });
});

describe("handleLoadError", () => {
  const missing = new TypeError("Failed to fetch dynamically imported module");

  it("reloads at the address the person was going to", async () => {
    expect(await handleLoadError(missing, to("/billing"))).toBe("reloading");
    expect(fetchMock).toHaveBeenCalledWith("/billing", {
      method: "HEAD",
      cache: "no-store",
    });
    expect(assign).toHaveBeenCalledWith("/billing");
  });

  it("reloads each address once, so a missing file can't loop", async () => {
    await handleLoadError(missing, to("/billing"));
    assign.mockClear();

    expect(await handleLoadError(missing, to("/billing"))).toBe("failed");
    expect(assign).not.toHaveBeenCalled();
  });

  it("still reloads another address after one reload", async () => {
    await handleLoadError(missing, to("/billing"));
    assign.mockClear();

    expect(await handleLoadError(missing, to("/account"))).toBe("reloading");
    expect(assign).toHaveBeenCalledWith("/account");
  });

  it("may reload again once a page has opened", async () => {
    await handleLoadError(missing, to("/billing"));
    forgetReload();
    assign.mockClear();

    expect(await handleLoadError(missing, to("/billing"))).toBe("reloading");
    expect(assign).toHaveBeenCalledWith("/billing");
  });

  it("stays put when the server can't be reached", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await handleLoadError(missing, to("/billing"))).toBe("failed");
    expect(assign).not.toHaveBeenCalled();
  });

  it("stays put when the server answers with an error", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 502 }));
    expect(await handleLoadError(missing, to("/billing"))).toBe("failed");
    expect(assign).not.toHaveBeenCalled();
  });

  it("stays put when it can't remember the reload", async () => {
    const blocked = () => {
      throw new DOMException("blocked", "SecurityError");
    };
    vi.stubGlobal("sessionStorage", {
      getItem: () => null,
      setItem: blocked,
      removeItem: blocked,
    });
    expect(await handleLoadError(missing, to("/billing"))).toBe("failed");
    expect(assign).not.toHaveBeenCalled();
  });

  it("ignores errors that aren't about a page file", async () => {
    expect(await handleLoadError(new Error("boom"), to("/billing"))).toBe(
      "ignored",
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });
});
