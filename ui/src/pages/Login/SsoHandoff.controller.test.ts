import { beforeEach, describe, expect, it, vi } from "vitest";
import { freshPinia } from "~/tests/pinia";
import { useSsoHandoffController } from "./SsoHandoff.controller";
import * as authApi from "~/services/auth.api";
import { ApiError } from "~/services/http.client";
import { browserSession } from "~/tests/browser-session";
import { mountController } from "~/tests/mount-controller";

const routerReplace = vi.hoisted(() => vi.fn());

vi.mock("vue-router", () => ({
  useRouter: () => ({ replace: routerReplace }),
}));

vi.mock("~/services/auth.api");

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve));
}

beforeEach(() => {
  freshPinia();
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/login/sso");
});

describe("useSsoHandoffController", () => {
  it("strips the code from the address bar", async () => {
    window.history.replaceState(null, "", "/login/sso#code=ssoh_abc");
    vi.mocked(authApi.exchangeSso).mockResolvedValueOnce({
      session: browserSession(),
      redirectTo: null,
    });
    mountController(useSsoHandoffController);
    await settle();
    expect(window.location.hash).toBe("");
  });

  it("trades the fragment code for a session and goes where sign-in started", async () => {
    window.history.replaceState(null, "", "/login/sso#code=ssoh_abc");
    vi.mocked(authApi.exchangeSso).mockResolvedValueOnce({
      session: browserSession(),
      redirectTo: "/projects/p/api",
    });
    const { controller } = mountController(useSsoHandoffController);
    await settle();
    expect(authApi.exchangeSso).toHaveBeenCalledWith("ssoh_abc");
    expect(routerReplace).toHaveBeenCalledWith("/projects/p/api");
    expect(controller.error.value).toBeNull();
  });

  it("falls back to projects when no redirect came back", async () => {
    window.history.replaceState(null, "", "/login/sso#code=ssoh_abc");
    vi.mocked(authApi.exchangeSso).mockResolvedValueOnce({
      session: browserSession(),
      redirectTo: null,
    });
    mountController(useSsoHandoffController);
    await settle();
    expect(routerReplace).toHaveBeenCalledWith({ name: "projects" });
  });

  it.each(["//evil.example", "https://evil.example/projects"])(
    "goes to projects instead of the off-site redirect %s",
    async (redirectTo) => {
      window.history.replaceState(null, "", "/login/sso#code=ssoh_abc");
      vi.mocked(authApi.exchangeSso).mockResolvedValueOnce({
        session: browserSession(),
        redirectTo,
      });
      mountController(useSsoHandoffController);
      await settle();
      expect(routerReplace).toHaveBeenCalledTimes(1);
      expect(routerReplace).toHaveBeenCalledWith({ name: "projects" });
    },
  );

  it("explains a missing code without asking the server", async () => {
    const { controller } = mountController(useSsoHandoffController);
    await settle();
    expect(controller.error.value).toContain("incomplete");
    expect(authApi.exchangeSso).not.toHaveBeenCalled();
  });

  it("explains an expired code and stays on the page", async () => {
    window.history.replaceState(null, "", "/login/sso#code=ssoh_old");
    vi.mocked(authApi.exchangeSso).mockRejectedValueOnce(
      new ApiError(401, { SSO_HANDOFF_INVALID: "expired" }),
    );
    const { controller } = mountController(useSsoHandoffController);
    await settle();
    expect(controller.error.value).toContain("expired");
    expect(routerReplace).not.toHaveBeenCalled();
  });
});
