import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "./http.client";
import { listAuditEvents, verifyAuditChain } from "./audit.api";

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

describe("audit api", () => {
  it("lists events without a query string when no filter is set", async () => {
    await listAuditEvents({});
    expect(sent().path).toBe("/api/v1/audit-events");
  });

  it("puts every filter in the query string", async () => {
    await listAuditEvents({
      cursor: "c1",
      limit: 50,
      action: "secret.read",
      projectId: "p1",
      environmentId: "e1",
      actor: "root",
    });
    expect(sent().path).toBe(
      "/api/v1/audit-events?cursor=c1&limit=50&action=secret.read&projectId=p1&environmentId=e1&actor=root",
    );
  });

  it("verifies the chain", async () => {
    await verifyAuditChain();
    expect(sent().path).toBe("/api/v1/audit-events/verify");
  });
});
