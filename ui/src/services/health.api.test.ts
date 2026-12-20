import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "./http.client";
import { fetchHealth } from "./health.api";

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

describe("health api", () => {
  it("fetches the health endpoint", async () => {
    await fetchHealth();
    expect(sent().path).toBe("/api/v1/health");
  });
});
