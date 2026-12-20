import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  apiRequest,
  onReauthenticationRequired,
  onSessionExpired,
  onUnauthorized,
  registerCsrfProvider,
} from "./http.client";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  registerCsrfProvider(() => null);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

describe("apiRequest", () => {
  it("returns the envelope message and data", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        success: true,
        message: "PROJECTS_FETCHED",
        data: [{ id: "prj_1" }],
      }),
    );
    const result = await apiRequest<{ id: string }[]>("/api/v1/projects");
    expect(result.message).toBe("PROJECTS_FETCHED");
    expect(result.data).toEqual([{ id: "prj_1" }]);
  });

  it("rejects a successful response with no typed envelope", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true }));
    await expect(apiRequest("/x")).rejects.toMatchObject({
      status: 200,
      codes: { INVALID_RESPONSE: expect.any(String) },
    });
  });

  it("sends a JSON body with the right content type", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ success: true, message: "OK", data: null }),
    );
    await apiRequest("/api/v1/projects", {
      method: "POST",
      body: { name: "app" },
    });
    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe("POST");
    expect(init.headers["Content-Type"]).toBe("application/json");
    expect(init.body).toBe(JSON.stringify({ name: "app" }));
  });

  it("adds the CSRF header to a mutation", async () => {
    registerCsrfProvider(() => "csrf_123");
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ success: true, message: "OK", data: null }),
    );
    await apiRequest("/x", { method: "POST" });
    expect(fetchMock.mock.calls[0][1].headers["X-Dopbase-CSRF"]).toBe(
      "csrf_123",
    );
  });

  it("leaves the CSRF header off a GET", async () => {
    registerCsrfProvider(() => "csrf_123");
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ success: true, message: "OK", data: null }),
    );
    await apiRequest("/x", { method: "GET" });
    expect(
      fetchMock.mock.calls[0][1].headers["X-Dopbase-CSRF"],
    ).toBeUndefined();
  });

  it("throws ApiError carrying the error code map", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { success: false, error: { EMAIL_INVALID: "Please use proper email" } },
        422,
      ),
    );
    const error: unknown = await apiRequest("/x").catch((cause) => cause);
    expect(error).toBeInstanceOf(ApiError);
    const apiError = error as ApiError;
    expect(apiError.status).toBe(422);
    expect(apiError.hasCode("EMAIL_INVALID")).toBe(true);
    expect(apiError.message).toBe("Please use proper email");
  });

  it("finds only the codes the server sent, not names from the object prototype", () => {
    const error = new ApiError(422, {
      EMAIL_INVALID: "Please use proper email",
    });
    expect(error.hasCode("toString")).toBe(false);
    expect(error.hasCode("constructor")).toBe(false);
  });

  it("notifies unauthorized listeners on 401", async () => {
    const spy = vi.fn();
    const off = onUnauthorized(spy);
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { success: false, error: { AUTHENTICATION_INVALID: "expired" } },
        401,
      ),
    );
    await expect(apiRequest("/x")).rejects.toBeInstanceOf(ApiError);
    expect(spy).toHaveBeenCalledTimes(1);
    off();
  });

  it("stops telling an unauthorized listener once it unsubscribes", async () => {
    const spy = vi.fn();
    onUnauthorized(spy)();
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { success: false, error: { AUTHENTICATION_INVALID: "expired" } },
        401,
      ),
    );
    await expect(apiRequest("/x")).rejects.toBeInstanceOf(ApiError);
    expect(spy).not.toHaveBeenCalled();
  });

  it("notifies session-expiry listeners when the CSRF token is rejected", async () => {
    const spy = vi.fn();
    const off = onSessionExpired(spy);
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          success: false,
          error: {
            AUTHORIZATION_DENIED: "A valid CSRF token is required.",
          },
        },
        403,
      ),
    );

    await expect(
      apiRequest("/api/v1/projects", {
        method: "POST",
        notifyAuthEvents: false,
      }),
    ).rejects.toBeInstanceOf(ApiError);
    expect(spy).toHaveBeenCalledTimes(1);
    off();
  });

  it("does not expire the session for other authorization denials", async () => {
    const spy = vi.fn();
    const off = onSessionExpired(spy);
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          success: false,
          error: { AUTHORIZATION_DENIED: "This action is not allowed." },
        },
        403,
      ),
    );

    await expect(apiRequest("/x")).rejects.toBeInstanceOf(ApiError);
    expect(spy).not.toHaveBeenCalled();
    off();
  });

  it("keeps a 401 quiet when auth notifications are off", async () => {
    const unauthorized = vi.fn();
    const off = onUnauthorized(unauthorized);
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { success: false, error: { AUTHENTICATION_INVALID: "no" } },
        401,
      ),
    );

    await expect(
      apiRequest("/reauth", { notifyAuthEvents: false }),
    ).rejects.toBeInstanceOf(ApiError);
    expect(unauthorized).not.toHaveBeenCalled();
    off();
  });

  it("keeps a reauthentication challenge quiet when auth notifications are off", async () => {
    const reauth = vi.fn();
    const off = onReauthenticationRequired(reauth);
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { success: false, error: { RECENT_AUTHENTICATION_REQUIRED: "no" } },
        403,
      ),
    );

    await expect(
      apiRequest("/reveal", { notifyAuthEvents: false }),
    ).rejects.toBeInstanceOf(ApiError);
    expect(reauth).not.toHaveBeenCalled();
    off();
  });

  it("notifies reauthentication listeners on the 403 challenge", async () => {
    const spy = vi.fn();
    const off = onReauthenticationRequired(spy);
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          success: false,
          error: { RECENT_AUTHENTICATION_REQUIRED: "confirm password" },
        },
        403,
      ),
    );
    await expect(apiRequest("/x")).rejects.toBeInstanceOf(ApiError);
    expect(spy).toHaveBeenCalledTimes(1);
    off();
  });

  it("does not treat other 403 codes as reauth challenges", async () => {
    const spy = vi.fn();
    const off = onReauthenticationRequired(spy);
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { success: false, error: { AUTHORIZATION_DENIED: "no" } },
        403,
      ),
    );
    await expect(apiRequest("/x")).rejects.toBeInstanceOf(ApiError);
    expect(spy).not.toHaveBeenCalled();
    off();
  });

  it("maps network failures to a status-0 ApiError", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("failed to fetch"));
    const error: unknown = await apiRequest("/x").catch((cause) => cause);
    expect(error).toBeInstanceOf(ApiError);
    const apiError = error as ApiError;
    expect(apiError.status).toBe(0);
    expect(apiError.hasCode("NETWORK_ERROR")).toBe(true);
  });
});

describe("apiRequest edge cases", () => {
  it("sends FormData as is, without a JSON content type", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ success: true, message: "OK", data: null }),
    );
    const form = new FormData();
    await apiRequest("/upload", { method: "POST", body: form });
    const [, init] = fetchMock.mock.calls[0];
    expect(init.body).toBe(form);
    expect(init.headers["Content-Type"]).toBeUndefined();
  });

  it("skips the CSRF header for anonymous mutations", async () => {
    registerCsrfProvider(() => "csrf_1");
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ success: true, message: "OK", data: null }),
    );
    await apiRequest("/login", { method: "POST", anonymous: true });
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers["X-Dopbase-CSRF"]).toBeUndefined();
  });

  it("returns a blob when asked", async () => {
    const blob = new Blob(["key"]);
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      blob: async () => blob,
    } as unknown as Response);
    const result = await apiRequest("/key", { responseType: "blob" });
    expect(result.data).toBe(blob);
  });

  it("rejects an unreadable success body", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError("bad json");
      },
    } as unknown as Response);
    await expect(apiRequest("/x")).rejects.toMatchObject({
      codes: { INVALID_RESPONSE: expect.any(String) },
    });
  });

  it("rethrows the abort reason when cancelled before the response", async () => {
    const scope = new AbortController();
    scope.abort("stopped");
    fetchMock.mockRejectedValueOnce(new Error("aborted"));
    await expect(apiRequest("/x", { signal: scope.signal })).rejects.toBe(
      "stopped",
    );
  });

  it("rethrows the abort reason when cancelled while the body arrives", async () => {
    const scope = new AbortController();
    scope.abort("stopped");
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error("cut off");
      },
    } as unknown as Response);
    await expect(apiRequest("/x", { signal: scope.signal })).rejects.toBe(
      "stopped",
    );
  });

  it("falls back to a generic code for an empty error body", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: {} }, 500));
    await expect(apiRequest("/x")).rejects.toMatchObject({
      status: 500,
      firstCode: "INTERNAL_ERROR",
    });
  });

  it("says the error body was unreadable when it isn't JSON", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 502,
      json: async () => {
        throw new SyntaxError("html");
      },
    } as unknown as Response);
    await expect(apiRequest("/x")).rejects.toMatchObject({
      status: 502,
      message: "The server returned an unreadable error response.",
    });
  });

  it("uses a default message when no code has one", () => {
    expect(new ApiError(500, {}).message).toBe("The request failed.");
  });

  it("stops telling a session-expiry listener once it unsubscribes", async () => {
    const listener = vi.fn();
    onSessionExpired(listener)();
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          success: false,
          error: { AUTHORIZATION_DENIED: "A valid CSRF token is required." },
        },
        403,
      ),
    );
    await expect(apiRequest("/x", { method: "POST" })).rejects.toBeInstanceOf(
      ApiError,
    );
    expect(listener).not.toHaveBeenCalled();
  });

  it("stops telling a reauthentication listener once it unsubscribes", async () => {
    const listener = vi.fn();
    onReauthenticationRequired(listener)();
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          success: false,
          error: { RECENT_AUTHENTICATION_REQUIRED: "confirm password" },
        },
        403,
      ),
    );
    await expect(apiRequest("/x")).rejects.toBeInstanceOf(ApiError);
    expect(listener).not.toHaveBeenCalled();
  });
});
