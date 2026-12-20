import { describe, expect, it, onTestFinished, vi } from "vitest";
import { useLoginHelpController } from "./LoginHelp.controller";
import * as authApi from "~/services/auth.api";
import { mountController } from "~/tests/mount-controller";
import { settle } from "~/tests/people";
import { RARELY_CHANGES } from "~/queries/options";

vi.mock("~/services/auth.api");

const methods: authApi.AuthMethods = {
  password: true,
  passwordForm: true,
  sso: null,
  cliBrowser: true,
};

describe("useLoginHelpController", () => {
  it("names the single sign-on provider", async () => {
    vi.mocked(authApi.fetchAuthMethods).mockResolvedValueOnce({
      password: true,
      passwordForm: true,
      sso: { name: "Google Workspace" },
      cliBrowser: true,
    });
    const { controller } = mountController(useLoginHelpController);
    await settle();
    expect(controller.ssoName.value).toBe("Google Workspace");
  });

  it("still helps when the server can't say how people sign in", async () => {
    vi.mocked(authApi.fetchAuthMethods).mockRejectedValueOnce(new Error(""));
    const { controller } = mountController(useLoginHelpController);
    await settle();
    expect(controller.ssoName.value).toBeNull();
  });

  it("doesn't ask the server again on load while the answer is fresh", async () => {
    vi.mocked(authApi.fetchAuthMethods).mockResolvedValue(methods);
    const { controller } = mountController(useLoginHelpController);
    await settle();
    await controller.load();
    expect(authApi.fetchAuthMethods).toHaveBeenCalledTimes(1);
  });

  it("asks the server again on load once the answer is stale", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    vi.mocked(authApi.fetchAuthMethods).mockResolvedValue(methods);
    const { controller } = mountController(useLoginHelpController);
    await settle();
    vi.setSystemTime(Date.now() + RARELY_CHANGES + 1);
    await controller.load();
    expect(authApi.fetchAuthMethods).toHaveBeenCalledTimes(2);
  });
});
