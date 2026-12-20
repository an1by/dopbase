import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, reactive } from "vue";
import { freshPinia } from "~/tests/pinia";
import { useImportSecretsController } from "./ImportSecrets.controller";
import { useImportStore } from "~/stores/import.store";
import { useReauthentication } from "~/composable";
import * as secretsApi from "~/services/secrets.api";
import * as authApi from "~/services/auth.api";
import { ApiError } from "~/services/http.client";
import { mountController } from "~/tests/mount-controller";
import { useQueryCache } from "@pinia/colada";
import { keys } from "~/queries/keys";

vi.mock("~/services/secrets.api");
vi.mock("~/services/auth.api");
const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
let route: { params: { projectRef: string; environmentName: string } };
vi.mock("vue-router", () => ({
  useRoute: () => route,
  useRouter: () => navigation,
}));

const preview = {
  addedKeys: [],
  updatedKeys: ["APP_SECRETS"],
  unchangedKeys: [],
  deletedKeys: [],
  dryRun: true,
  revision: "revision-1",
};
function challenge() {
  return new ApiError(403, {
    RECENT_AUTHENTICATION_REQUIRED: "Confirm your password.",
  });
}

beforeEach(() => {
  freshPinia();
  useReauthentication().dismiss();
  vi.resetAllMocks();
  route = reactive({
    params: { projectRef: "project", environmentName: "dev" },
  });
  useImportStore().begin({
    environmentId: "env_1",
    environmentName: "dev",
    fileName: "test.env",
    entries: [{ key: "APP_SECRETS", value: "fixture-value" }],
    errors: [],
  });
  vi.mocked(authApi.reauthenticate).mockResolvedValue();
  vi.mocked(secretsApi.importSecrets).mockResolvedValue(preview);
});

describe("import password confirmation", () => {
  it("retries the preview with the same request once you confirm your password", async () => {
    const { controller: c } = mountController(useImportSecretsController);
    vi.mocked(secretsApi.importSecrets).mockRejectedValueOnce(challenge());
    const validating = c.validate();
    await vi.waitFor(() =>
      expect(secretsApi.importSecrets).toHaveBeenCalledTimes(1),
    );

    await useReauthentication().submit("fixture-password");
    await validating;

    expect(secretsApi.importSecrets).toHaveBeenCalledTimes(2);
    expect(secretsApi.importSecrets).toHaveBeenLastCalledWith(
      "env_1",
      {
        mode: "merge",
        dryRun: true,
        entries: [{ key: "APP_SECRETS", value: "fixture-value" }],
      },
      expect.any(AbortSignal),
    );
    expect(c.stage.value).toBe("dry");
    expect(c.working.value).toBe(false);
  });

  it("retries the apply with the same request once you confirm your password", async () => {
    const { controller: c } = mountController(useImportSecretsController);
    await c.validate();
    vi.mocked(secretsApi.importSecrets).mockRejectedValueOnce(challenge());
    const applying = c.apply();
    await vi.waitFor(() =>
      expect(secretsApi.importSecrets).toHaveBeenCalledTimes(2),
    );

    await useReauthentication().submit("fixture-password");
    await applying;

    expect(secretsApi.importSecrets).toHaveBeenCalledTimes(3);
    expect(secretsApi.importSecrets).toHaveBeenLastCalledWith(
      "env_1",
      {
        mode: "merge",
        dryRun: false,
        entries: [{ key: "APP_SECRETS", value: "fixture-value" }],
        expectedRevision: "revision-1",
      },
      expect.any(AbortSignal),
    );
    expect(navigation.push).toHaveBeenCalledWith({
      name: "environment",
      params: { projectRef: "project", environmentName: "dev" },
      query: { imported: expect.any(String) },
    });
    expect(c.working.value).toBe(false);
  });

  it.each(["validate", "apply"] as const)(
    "sends nothing for a second %s while the password prompt is open",
    async (action) => {
      const { controller: c } = mountController(useImportSecretsController);
      if (action === "apply") await c.validate();
      const before = vi.mocked(secretsApi.importSecrets).mock.calls.length;
      vi.mocked(secretsApi.importSecrets).mockRejectedValueOnce(challenge());
      void c[action]();
      await vi.waitFor(() =>
        expect(secretsApi.importSecrets).toHaveBeenCalledTimes(before + 1),
      );

      await c[action]();

      expect(secretsApi.importSecrets).toHaveBeenCalledTimes(before + 1);
    },
  );

  it.each([
    "cancel",
    "unmount",
    "environment",
    "draft",
    "entries",
    "mode",
    "dismiss",
  ])("does not resume a preview after %s", async (action) => {
    const { controller: c, unmount } = mountController(
      useImportSecretsController,
    );
    vi.mocked(secretsApi.importSecrets).mockRejectedValueOnce(challenge());
    const validating = c.validate();
    await vi.waitFor(() =>
      expect(secretsApi.importSecrets).toHaveBeenCalledTimes(1),
    );
    await nextTick();
    if (action === "cancel") c.cancel();
    if (action === "unmount") unmount();
    if (action === "environment") route.params.environmentName = "staging";
    if (action === "draft")
      useImportStore().begin({
        environmentId: "env_1",
        environmentName: "dev",
        fileName: "new.env",
        entries: [{ key: "OTHER", value: "new" }],
        errors: [],
      });
    if (action === "entries")
      useImportStore().pending!.entries[0]!.value = "changed";
    if (action === "mode") c.mode.value = "replace";
    if (action === "dismiss") useReauthentication().dismiss();
    await validating;
    await useReauthentication().submit("fixture-password");
    expect(secretsApi.importSecrets).toHaveBeenCalledTimes(1);
    expect(c.stage.value).toBe("review");
    expect(c.actionError.value).toBeNull();
  });

  it("does not apply a replaced draft after confirmation", async () => {
    const { controller: c } = mountController(useImportSecretsController);
    await c.validate();
    vi.mocked(secretsApi.importSecrets).mockRejectedValueOnce(challenge());
    const applying = c.apply();
    await vi.waitFor(() =>
      expect(secretsApi.importSecrets).toHaveBeenCalledTimes(2),
    );
    useImportStore().pending!.entries[0]!.value = "changed";
    await applying;
    await useReauthentication().submit("fixture-password");
    expect(secretsApi.importSecrets).toHaveBeenCalledTimes(2);
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("ignores a preview response that arrives after changing environments", async () => {
    const { controller: c } = mountController(useImportSecretsController);
    let finish!: (value: typeof preview) => void;
    vi.mocked(secretsApi.importSecrets).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const validating = c.validate();
    route.params.environmentName = "staging";
    finish(preview);
    await validating;
    expect(c.stage.value).toBe("review");
    expect(c.effectGroups.value).toEqual([]);
  });

  it("requires another preview when the revision becomes stale during confirmation", async () => {
    const { controller: c } = mountController(useImportSecretsController);
    await c.validate();
    vi.mocked(secretsApi.importSecrets)
      .mockRejectedValueOnce(challenge())
      .mockRejectedValueOnce(
        new ApiError(409, { IMPORT_PREVIEW_STALE: "Changed." }),
      );
    const applying = c.apply();
    await vi.waitFor(() =>
      expect(secretsApi.importSecrets).toHaveBeenCalledTimes(2),
    );
    await useReauthentication().submit("fixture-password");
    await applying;
    expect(c.stage.value).toBe("review");
    expect(c.actionError.value).toBe(
      "The secrets changed. Preview the import again.",
    );
    await c.apply();
    expect(secretsApi.importSecrets).toHaveBeenCalledTimes(3);
    expect(navigation.push).not.toHaveBeenCalled();
  });
});

describe("import review", () => {
  it("marks the file secrets an import would overwrite or delete", async () => {
    vi.mocked(secretsApi.importSecrets).mockResolvedValue({
      addedKeys: ["NEW_KEY"],
      updatedKeys: ["APP_SECRETS", "TLS_CERT"],
      unchangedKeys: ["PORT"],
      deletedKeys: ["ANDROID_KEYSTORE", "OLD_KEY"],
      dryRun: true,
      revision: "revision-1",
      fileKeys: ["ANDROID_KEYSTORE", "TLS_CERT"],
    });
    const { controller: c } = mountController(useImportSecretsController);

    await c.validate();

    expect(c.effectGroups.value).toEqual([
      { label: "added", keys: ["NEW_KEY"] },
      { label: "updated", keys: ["APP_SECRETS", "TLS_CERT (file)"] },
      { label: "unchanged", keys: ["PORT"] },
      { label: "deleted", keys: ["ANDROID_KEYSTORE (file)", "OLD_KEY"] },
    ]);
  });

  it("lists plain keys when an older server names no files", async () => {
    const { controller: c } = mountController(useImportSecretsController);

    await c.validate();

    expect(c.effectGroups.value).toEqual([
      { label: "updated", keys: ["APP_SECRETS"] },
    ]);
  });
});

describe("import edges", () => {
  it("sends you back to the environment without a pending import", () => {
    useImportStore().clear();
    mountController(useImportSecretsController);

    expect(navigation.replace).toHaveBeenCalledWith({
      name: "environment",
      params: route.params,
    });
  });

  it("does nothing on apply before a preview", async () => {
    const { controller: c } = mountController(useImportSecretsController);

    await c.apply();

    expect(secretsApi.importSecrets).not.toHaveBeenCalled();
  });

  it("says why a preview failed", async () => {
    vi.mocked(secretsApi.importSecrets).mockRejectedValueOnce(
      new Error("boom"),
    );
    const { controller: c } = mountController(useImportSecretsController);

    await c.validate();

    expect(c.actionError.value).toBe("boom");
    expect(c.working.value).toBe(false);
  });

  it("says the import is not valid when a preview fails without a message", async () => {
    vi.mocked(secretsApi.importSecrets).mockRejectedValueOnce("down");
    const { controller: c } = mountController(useImportSecretsController);

    await c.validate();

    expect(c.actionError.value).toBe(
      "The import is not valid. Check the file and try again.",
    );
  });

  it("ignores an aborted preview request", async () => {
    vi.mocked(secretsApi.importSecrets).mockRejectedValueOnce(
      new DOMException("Aborted", "AbortError"),
    );
    const { controller: c } = mountController(useImportSecretsController);

    await c.validate();

    expect(c.actionError.value).toBeNull();
  });

  it("says why an apply failed", async () => {
    const { controller: c } = mountController(useImportSecretsController);
    await c.validate();
    vi.mocked(secretsApi.importSecrets).mockRejectedValueOnce(
      new Error("boom"),
    );

    await c.apply();

    expect(c.actionError.value).toBe("boom");
  });

  it("ignores an aborted apply", async () => {
    const { controller: c } = mountController(useImportSecretsController);
    await c.validate();
    vi.mocked(secretsApi.importSecrets).mockRejectedValueOnce(
      new DOMException("Aborted", "AbortError"),
    );

    await c.apply();

    expect(c.actionError.value).toBeNull();
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("applies the import and opens the environment to show what it did", async () => {
    const { controller: c } = mountController(useImportSecretsController);
    await c.validate();

    await c.apply();

    expect(navigation.push).toHaveBeenCalledWith({
      name: "environment",
      params: { projectRef: "project", environmentName: "dev" },
      query: { imported: expect.any(String) },
    });
  });

  it("drops the cached secrets once the import is applied", async () => {
    const cache = useQueryCache();
    cache.setQueryData(keys.secrets.of("env_1"), [{ key: "OLD" }]);
    const { controller: c } = mountController(useImportSecretsController);
    await c.validate();

    await c.apply();

    expect(cache.get(keys.secrets.of("env_1"))?.state.value.data).toBe(
      undefined,
    );
  });

  it("stays put when the import lands after Cancel", async () => {
    const { controller: c } = mountController(useImportSecretsController);
    await c.validate();
    let finish!: (value: typeof preview) => void;
    vi.mocked(secretsApi.importSecrets).mockReturnValueOnce(
      new Promise((resolve) => (finish = resolve)),
    );
    const applying = c.apply();
    c.cancel();
    finish({ ...preview, dryRun: false });
    await applying;

    expect(navigation.push).toHaveBeenCalledTimes(1);
    expect(navigation.push).not.toHaveBeenCalledWith(
      expect.objectContaining({ query: expect.anything() }),
    );
  });
});
