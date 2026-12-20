import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest, type ApiRequestOptions } from "./http.client";
import * as projects from "./projects.api";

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

describe("projects api", () => {
  const init: projects.InitProjectRequest = {
    projectName: "app",
    environmentName: "dev",
    entries: [{ key: "A", value: "1" }],
  };
  const cases: Case[] = [
    [
      "listProjects",
      () => projects.listProjects(),
      "/api/v1/projects",
      { method: "GET" },
    ],
    [
      "createProject",
      () => projects.createProject("app"),
      "/api/v1/projects",
      { method: "POST", body: { name: "app" } },
    ],
    [
      "initProject",
      () => projects.initProject(init),
      "/api/v1/projects/init",
      { method: "POST", body: init },
    ],
    [
      "showProject",
      () => projects.showProject("app"),
      "/api/v1/projects/app",
      { method: "GET" },
    ],
    [
      "renameProject",
      () => projects.renameProject("app", "web"),
      "/api/v1/projects/app",
      { method: "PATCH", body: { name: "web" } },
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
      data: { affected: { environments: 1 } },
    });
    await expect(projects.deleteProject("my app")).resolves.toEqual({
      environments: 1,
    });
    expect(sent()).toMatchObject({
      path: "/api/v1/projects/my%20app",
      method: "DELETE",
    });
  });
});
