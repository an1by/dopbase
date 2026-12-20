import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest, type ApiRequestOptions } from "./http.client";
import * as instance from "./instance.api";

vi.mock("./http.client", () => ({ apiRequest: vi.fn() }));

const request = vi.mocked(apiRequest);

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue({ message: "OK", data: {} });
});

type Case = [string, () => Promise<unknown>, string, ApiRequestOptions];

describe("instance api", () => {
  const cases: Case[] = [
    [
      "fetchInstanceStatus",
      () => instance.fetchInstanceStatus(),
      "/api/v1/instance",
      { method: "GET" },
    ],
    [
      "fetchStatus",
      () => instance.fetchStatus(),
      "/api/v1/status",
      { method: "GET" },
    ],
    [
      "runStatusChecks",
      () => instance.runStatusChecks(),
      "/api/v1/status/checks/run",
      { method: "POST" },
    ],
    [
      "fetchFactoryResetPreview",
      () => instance.fetchFactoryResetPreview(),
      "/api/v1/instance/factory-reset",
      { method: "GET" },
    ],
    [
      "factoryReset",
      () => instance.factoryReset("pw", "RESET", true),
      "/api/v1/instance/factory-reset",
      {
        method: "POST",
        body: {
          currentPassword: "pw",
          confirmation: "RESET",
          acknowledged: true,
        },
      },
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
