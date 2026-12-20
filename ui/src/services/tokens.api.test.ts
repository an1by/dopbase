import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest, type ApiRequestOptions } from "./http.client";
import * as tokens from "./tokens.api";

vi.mock("./http.client", () => ({ apiRequest: vi.fn() }));

const request = vi.mocked(apiRequest);

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue({ message: "OK", data: {} });
});

type Case = [string, () => Promise<unknown>, string, ApiRequestOptions];

describe("runner tokens api", () => {
  const create: tokens.CreateTokenRequest = {
    name: "ci",
    role: "read",
    expiresIn: "90d",
  };
  const cases: Case[] = [
    [
      "listTokens",
      () => tokens.listTokens("e1"),
      "/api/v1/environments/e1/tokens",
      { method: "GET" },
    ],
    [
      "createToken",
      () => tokens.createToken("e1", create),
      "/api/v1/environments/e1/tokens",
      { method: "POST", body: create },
    ],
    [
      "revokeToken",
      () => tokens.revokeToken("t1"),
      "/api/v1/tokens/t1/revoke",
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
