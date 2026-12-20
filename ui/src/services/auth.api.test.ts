import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest, type ApiRequestOptions } from "./http.client";
import * as auth from "./auth.api";

vi.mock("./http.client", () => ({ apiRequest: vi.fn() }));

const request = vi.mocked(apiRequest);

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue({ message: "OK", data: {} });
});

type Case = [string, () => Promise<unknown>, string, ApiRequestOptions];

describe("auth api", () => {
  const quiet = { notifyAuthEvents: false } as const;
  const cases: Case[] = [
    [
      "login",
      () =>
        auth.login({
          email: "root@dopbase.com",
          password: "pw",
          sessionKind: "browser",
        }),
      "/api/v1/auth/login",
      {
        method: "POST",
        body: {
          email: "root@dopbase.com",
          password: "pw",
          sessionKind: "browser",
        },
        anonymous: true,
      },
    ],
    ["logout", () => auth.logout(), "/api/v1/auth/logout", { method: "POST" }],
    [
      "fetchSession",
      () => auth.fetchSession(),
      "/api/v1/auth/session",
      { method: "GET" },
    ],
    [
      "fetchSession (quiet)",
      () => auth.fetchSession(quiet),
      "/api/v1/auth/session",
      { method: "GET", ...quiet },
    ],
    [
      "reauthenticate",
      () => auth.reauthenticate("pw"),
      "/api/v1/auth/reauthenticate",
      { method: "POST", body: { password: "pw" }, ...quiet },
    ],
    [
      "changePassword",
      () => auth.changePassword("a", "b"),
      "/api/v1/auth/change-password",
      {
        method: "POST",
        body: { currentPassword: "a", newPassword: "b" },
        ...quiet,
      },
    ],
    [
      "fetchAuthMethods",
      () => auth.fetchAuthMethods(),
      "/api/v1/auth/methods",
      { method: "GET", anonymous: true },
    ],
    [
      "inspectCliLogin",
      () => auth.inspectCliLogin("ABCD"),
      "/api/v1/auth/cli/inspect",
      { method: "POST", body: { userCode: "ABCD" }, ...quiet },
    ],
    [
      "approveCliLogin",
      () => auth.approveCliLogin("ABCD"),
      "/api/v1/auth/cli/approve",
      { method: "POST", body: { userCode: "ABCD" }, ...quiet },
    ],
    [
      "denyCliLogin",
      () => auth.denyCliLogin("ABCD"),
      "/api/v1/auth/cli/deny",
      { method: "POST", body: { userCode: "ABCD" }, ...quiet },
    ],
    [
      "exchangeSso",
      () => auth.exchangeSso("code"),
      "/api/v1/auth/sso/exchange",
      { method: "POST", body: { code: "code" }, anonymous: true },
    ],
    [
      "launch",
      () => auth.launch("id", "pass"),
      "/api/v1/auth/launch",
      {
        method: "POST",
        body: { identity: "id", passcode: "pass" },
        anonymous: true,
      },
    ],
    [
      "fetchSsoIdentity",
      () => auth.fetchSsoIdentity(),
      "/api/v1/auth/sso/identity",
      { method: "GET" },
    ],
    [
      "unlinkSso",
      () => auth.unlinkSso(),
      "/api/v1/auth/sso/identity",
      { method: "DELETE" },
    ],
  ];

  it.each(cases)(
    "%s sends the right request",
    async (_name, call, path, options) => {
      await call();
      const [sentPath, sentOptions] = request.mock.calls[0] ?? [];
      expect(sentPath).toBe(path);
      expect({ ...sentOptions, method: sentOptions?.method ?? "GET" }).toEqual(
        options,
      );
    },
  );

  it("starts linking SSO with a POST and returns the authorize URL", async () => {
    request.mockResolvedValue({
      message: "OK",
      data: { authorizeUrl: "https://idp/link" },
    });
    await expect(auth.startSsoLink()).resolves.toBe("https://idp/link");
    expect(request).toHaveBeenCalledWith("/api/v1/auth/sso/link", {
      method: "POST",
    });
  });

  it("starts SSO reauthentication with a POST and returns the authorize URL", async () => {
    request.mockResolvedValue({
      message: "OK",
      data: { authorizeUrl: "https://idp/reauth" },
    });
    await expect(auth.startSsoReauth()).resolves.toBe("https://idp/reauth");
    expect(request).toHaveBeenCalledWith("/api/v1/auth/sso/reauth", {
      method: "POST",
    });
  });

  it("adds the redirect to the SSO start URL only when given", () => {
    expect(auth.ssoStartUrl()).toBe("/api/v1/auth/sso/start");
    expect(auth.ssoStartUrl("/projects?a=1")).toBe(
      "/api/v1/auth/sso/start?redirect=%2Fprojects%3Fa%3D1",
    );
  });
});
