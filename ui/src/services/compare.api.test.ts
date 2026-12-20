import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "./http.client";
import { compareEnvironments, copySecret } from "./compare.api";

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

describe("compare api", () => {
  it("compares against the other environments", async () => {
    await compareEnvironments("e1", ["e2", "e3"]);
    expect(sent().path).toBe("/api/v1/environments/e1/compare?with=e2%2Ce3");
  });

  it("sends the expected version only when there is one", async () => {
    await copySecret("e1", "API_KEY", "e2", 3);
    expect(sent()).toMatchObject({
      path: "/api/v1/environments/e1/secrets/API_KEY/copy",
      body: { from: "e2", expectedVersion: 3 },
    });
    request.mockClear();
    await copySecret("e1", "API_KEY", "e2", null);
    expect(sent().body).toEqual({ from: "e2" });
  });
});
