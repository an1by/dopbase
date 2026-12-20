import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest, type ApiRequestOptions } from "./http.client";
import * as envs from "./environments.api";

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

describe("environments api", () => {
  const cases: Case[] = [
    [
      "listEnvironments (all)",
      () => envs.listEnvironments(),
      "/api/v1/environments",
      { method: "GET" },
    ],
    [
      "listEnvironments (project)",
      () => envs.listEnvironments("my app"),
      "/api/v1/environments?project=my%20app",
      { method: "GET" },
    ],
    [
      "createEnvironment",
      () => envs.createEnvironment("p1", "dev"),
      "/api/v1/projects/p1/environments",
      { method: "POST", body: { name: "dev", protected: false } },
    ],
    [
      "createEnvironment (protected)",
      () => envs.createEnvironment("p1", "prod", true),
      "/api/v1/projects/p1/environments",
      { method: "POST", body: { name: "prod", protected: true } },
    ],
    [
      "showEnvironment",
      () => envs.showEnvironment("e1"),
      "/api/v1/environments/e1",
      { method: "GET" },
    ],
    [
      "renameEnvironment",
      () => envs.renameEnvironment("e1", "prod"),
      "/api/v1/environments/e1",
      { method: "PATCH", body: { name: "prod" } },
    ],
    [
      "setEnvironmentProtected (on)",
      () => envs.setEnvironmentProtected("e1", true),
      "/api/v1/environments/e1",
      { method: "PATCH", body: { protected: true } },
    ],
    [
      "setEnvironmentProtected (off)",
      () => envs.setEnvironmentProtected("e1", false),
      "/api/v1/environments/e1",
      { method: "PATCH", body: { protected: false } },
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

  it("returns the affected counts on delete", async () => {
    request.mockResolvedValue({
      message: "OK",
      data: { affected: { secrets: 2 } },
    });
    await expect(envs.deleteEnvironment("e1")).resolves.toEqual({ secrets: 2 });
    expect(sent().method).toBe("DELETE");
  });
});
