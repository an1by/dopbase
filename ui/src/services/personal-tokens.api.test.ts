import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest, type ApiRequestOptions } from "./http.client";
import * as tokens from "./personal-tokens.api";

vi.mock("./http.client", () => ({ apiRequest: vi.fn() }));

const request = vi.mocked(apiRequest);

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue({ message: "OK", data: {} });
});

type Case = [string, () => Promise<unknown>, string, ApiRequestOptions];

describe("personal tokens api", () => {
  const create: tokens.CreatePersonalTokenRequest = {
    name: "laptop",
    level: "read",
    scopeType: "project",
    scope: "app",
    expiresIn: "30d",
  };
  const cases: Case[] = [
    [
      "listPersonalTokens (me)",
      () => tokens.listPersonalTokens(),
      "/api/v1/users/me/tokens",
      { method: "GET" },
    ],
    [
      "listPersonalTokens (user)",
      () => tokens.listPersonalTokens("u1"),
      "/api/v1/users/u1/tokens",
      { method: "GET" },
    ],
    [
      "createPersonalToken",
      () => tokens.createPersonalToken("me", create),
      "/api/v1/users/me/tokens",
      { method: "POST", body: create },
    ],
    [
      "revokePersonalToken",
      () => tokens.revokePersonalToken("me", "t1"),
      "/api/v1/users/me/tokens/t1/revoke",
      { method: "POST" },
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
});
