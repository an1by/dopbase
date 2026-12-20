import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest, type ApiRequestOptions } from "./http.client";
import * as sso from "./sso.api";

vi.mock("./http.client", () => ({ apiRequest: vi.fn() }));

const request = vi.mocked(apiRequest);

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue({ message: "OK", data: {} });
});

type Case = [string, () => Promise<unknown>, string, ApiRequestOptions];

describe("sso api", () => {
  const provider: sso.SaveSsoProviderRequest = {
    preset: "generic",
    displayName: "Okta",
    issuer: "https://idp.dopbase.com",
    clientId: "dopbase",
    clientSecret: "s3cret",
  };
  const cases: Case[] = [
    [
      "fetchSsoSettings",
      () => sso.fetchSsoSettings(),
      "/api/v1/sso/provider",
      { method: "GET" },
    ],
    [
      "saveSsoProvider",
      () => sso.saveSsoProvider(provider),
      "/api/v1/sso/provider",
      { method: "PUT", body: provider },
    ],
    [
      "setSsoEnabled",
      () => sso.setSsoEnabled(true),
      "/api/v1/sso/provider/enabled",
      { method: "PUT", body: { enabled: true } },
    ],
    [
      "deleteSsoProvider",
      () => sso.deleteSsoProvider(),
      "/api/v1/sso/provider",
      { method: "DELETE" },
    ],
    [
      "setSsoRequired",
      () => sso.setSsoRequired(false),
      "/api/v1/sso/provider/required",
      { method: "PUT", body: { required: false } },
    ],
    [
      "setSsoPasswordFormHidden",
      () => sso.setSsoPasswordFormHidden(true),
      "/api/v1/sso/provider/password-form",
      { method: "PUT", body: { hidden: true } },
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
