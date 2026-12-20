import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest, type ApiRequestOptions } from "./http.client";
import * as users from "./users.api";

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

describe("users api", () => {
  const cases: Case[] = [
    [
      "fetchUsers",
      () => users.fetchUsers(),
      "/api/v1/users",
      { method: "GET" },
    ],
    [
      "fetchUserIdentities",
      () => users.fetchUserIdentities(),
      "/api/v1/users/identities",
      { method: "GET" },
    ],
    [
      "updateUser",
      () => users.updateUser("u1", { email: "a@dopbase.com" }),
      "/api/v1/users/u1",
      { method: "PATCH", body: { email: "a@dopbase.com" } },
    ],
    [
      "deleteUser",
      () => users.deleteUser("u1"),
      "/api/v1/users/u1",
      { method: "DELETE" },
    ],
    [
      "unlinkUserSso",
      () => users.unlinkUserSso("u1"),
      "/api/v1/users/u1/sso",
      { method: "DELETE" },
    ],
    [
      "fetchUser",
      () => users.fetchUser("u1"),
      "/api/v1/users/u1",
      { method: "GET" },
    ],
    [
      "disableUser",
      () => users.disableUser("u1"),
      "/api/v1/users/u1/disable",
      { method: "POST" },
    ],
    [
      "enableUser",
      () => users.enableUser("u1"),
      "/api/v1/users/u1/enable",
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

  it("creates a user as a member when no role is given", async () => {
    await users.createUser("a@dopbase.com", "pw");
    expect(sent()).toEqual({
      path: "/api/v1/users",
      method: "POST",
      body: { email: "a@dopbase.com", password: "pw", role: "member" },
    });
  });

  it("creates a user with a custom role by its id", async () => {
    await users.createUser("a@dopbase.com", "pw", { roleId: "r1" });
    expect(sent().body).toEqual({
      email: "a@dopbase.com",
      password: "pw",
      roleId: "r1",
    });
  });

  it("leaves the password out when none is given", async () => {
    await users.createUser("a@dopbase.com", "", "admin");
    expect(sent().body).toEqual({ email: "a@dopbase.com", role: "admin" });
  });
});
