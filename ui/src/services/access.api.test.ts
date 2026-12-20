import { beforeEach, describe, expect, it, vi } from "vitest";
import * as access from "./access.api";
import { reaches } from "./access.api";
import { apiRequest, type ApiRequestOptions } from "./http.client";

vi.mock("./http.client", () => ({ apiRequest: vi.fn() }));

const request = vi.mocked(apiRequest);

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue({ message: "OK", data: {} });
});

describe("reaches", () => {
  it("compares levels in order, with no level reaching nothing", () => {
    expect(reaches("write", "read")).toBe(true);
    expect(reaches("read", "read")).toBe(true);
    expect(reaches("metadata", "read")).toBe(false);
    expect(reaches("project_manager", "manage")).toBe(true);
    expect(reaches(undefined, "metadata")).toBe(false);
  });
});

describe("access api", () => {
  const grant: access.SetGrantRequest = {
    principalType: "user",
    principalId: "u1",
    scopeType: "project",
    scope: "app",
    level: "read",
  };
  const G = "/api/v1/groups";
  const cases: [string, () => Promise<unknown>, string, ApiRequestOptions][] = [
    [
      "setGrant",
      () => access.setGrant(grant),
      "/api/v1/grants",
      { method: "PUT", body: grant },
    ],
    [
      "removeGrant",
      () => access.removeGrant("g 1"),
      "/api/v1/grants/g%201",
      { method: "DELETE" },
    ],
    [
      "fetchProjectAccess",
      () => access.fetchProjectAccess("app"),
      "/api/v1/projects/app/access",
      { method: "GET" },
    ],
    [
      "fetchUserAccess",
      () => access.fetchUserAccess("u1"),
      "/api/v1/users/u1/access",
      { method: "GET" },
    ],
    ["fetchGroups", () => access.fetchGroups(), G, { method: "GET" }],
    ["fetchGroup", () => access.fetchGroup("g1"), `${G}/g1`, { method: "GET" }],
    [
      "createGroup",
      () => access.createGroup("Ops", "team"),
      G,
      { method: "POST", body: { name: "Ops", description: "team" } },
    ],
    [
      "updateGroup",
      () => access.updateGroup("g1", { name: "Ops" }),
      `${G}/g1`,
      { method: "PATCH", body: { name: "Ops" } },
    ],
    [
      "deleteGroup",
      () => access.deleteGroup("g1"),
      `${G}/g1`,
      { method: "DELETE" },
    ],
    [
      "addGroupMember",
      () => access.addGroupMember("g1", "u1"),
      `${G}/g1/members/u1`,
      { method: "PUT" },
    ],
    [
      "removeGroupMember",
      () => access.removeGroupMember("g1", "u1"),
      `${G}/g1/members/u1`,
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
