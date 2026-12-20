import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest, type ApiRequestOptions } from "./http.client";
import * as roles from "./roles.api";

vi.mock("./http.client", () => ({ apiRequest: vi.fn() }));

const request = vi.mocked(apiRequest);

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue({ message: "OK", data: {} });
});

type Case = [string, () => Promise<unknown>, string, ApiRequestOptions];

describe("roles api", () => {
  const settings: roles.RoleSettings = {
    name: "Ops",
    description: "On call",
    capabilities: ["users.view", "audit.read"],
    maxLevel: "write",
    signIn: "interactive",
  };
  const cases: Case[] = [
    [
      "fetchRoles",
      () => roles.fetchRoles(),
      "/api/v1/roles",
      { method: "GET" },
    ],
    [
      "createRole",
      () => roles.createRole(settings),
      "/api/v1/roles",
      { method: "POST", body: settings },
    ],
    [
      "updateRole",
      () => roles.updateRole("r1", { name: "Ops", maxLevel: "read" }),
      "/api/v1/roles/r1",
      { method: "PATCH", body: { name: "Ops", maxLevel: "read" } },
    ],
    [
      "deleteRole",
      () => roles.deleteRole("r1"),
      "/api/v1/roles/r1",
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
});
