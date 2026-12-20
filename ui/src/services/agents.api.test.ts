import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest, type ApiRequestOptions } from "./http.client";
import * as agents from "./agents.api";
import type { CreatePersonalTokenRequest } from "./personal-tokens.api";

vi.mock("./http.client", () => ({ apiRequest: vi.fn() }));

const request = vi.mocked(apiRequest);

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue({ message: "OK", data: {} });
});

function sent(): { path: string; method: string; body: unknown } {
  const [path, options] = request.mock.calls[0] ?? [];
  return {
    path: String(path),
    method: options?.method ?? "GET",
    body: options?.body,
  };
}

type Case = [string, () => Promise<unknown>, string, ApiRequestOptions];

describe("agents api", () => {
  const token: CreatePersonalTokenRequest = {
    name: "ci",
    expiresIn: "30d",
    replaceExisting: true,
  };
  const cases: Case[] = [
    [
      "fetchAgents",
      () => agents.fetchAgents(),
      "/api/v1/agents",
      { method: "GET" },
    ],
    [
      "fetchAgent",
      () => agents.fetchAgent("a 1"),
      "/api/v1/agents/a%201",
      { method: "GET" },
    ],
    [
      "createAgent",
      () => agents.createAgent("bot"),
      "/api/v1/agents",
      { method: "POST", body: { name: "bot" } },
    ],
    [
      "updateAgent",
      () => agents.updateAgent("a1", { name: "x", ownerId: "u2" }),
      "/api/v1/agents/a1",
      { method: "PATCH", body: { name: "x", ownerId: "u2" } },
    ],
    [
      "deleteAgent",
      () => agents.deleteAgent("a1"),
      "/api/v1/agents/a1",
      { method: "DELETE" },
    ],
    [
      "disableAgent",
      () => agents.disableAgent("a1"),
      "/api/v1/agents/a1/disable",
      { method: "POST" },
    ],
    [
      "enableAgent",
      () => agents.enableAgent("a1"),
      "/api/v1/agents/a1/enable",
      { method: "POST" },
    ],
    [
      "fetchAgentAccess",
      () => agents.fetchAgentAccess("a1"),
      "/api/v1/agents/a1/access",
      { method: "GET" },
    ],
    [
      "listAgentTokens",
      () => agents.listAgentTokens("a1"),
      "/api/v1/agents/a1/tokens",
      { method: "GET" },
    ],
    [
      "createAgentToken",
      () => agents.createAgentToken("a1", token),
      "/api/v1/agents/a1/tokens",
      { method: "POST", body: token },
    ],
    [
      "revokeAgentToken",
      () => agents.revokeAgentToken("a1", "t1"),
      "/api/v1/agents/a1/tokens/t1/revoke",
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

  it("sends the role only when one is picked", async () => {
    await agents.createAgent("bot", "role_1");
    expect(sent().body).toEqual({ name: "bot", roleId: "role_1" });
    request.mockClear();
    await agents.createAgent("bot");
    expect(sent().body).toEqual({ name: "bot" });
  });
});
