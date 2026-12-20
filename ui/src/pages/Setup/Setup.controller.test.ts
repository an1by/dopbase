import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { freshPinia } from "~/tests/pinia";
import { MIN_PASSWORD_LENGTH, useSetupController } from "./Setup.controller";
import { MAX_PASSWORD_LENGTH } from "~/utils/validation";
import * as bootstrapApi from "~/services/bootstrap.api";
import * as backupsApi from "~/services/backups.api";
import { ApiError } from "~/services/http.client";
import { copyText } from "~/utils/clipboard";
import { recoveryKitFileName } from "./recovery-kit";

const routerPush = vi.hoisted(() => vi.fn());
const routerReplace = vi.hoisted(() => vi.fn());
const routeQuery = vi.hoisted(() => ({}) as Record<string, unknown>);

vi.mock("vue-router", () => ({
  useRouter: () => ({ push: routerPush, replace: routerReplace }),
  useRoute: () => ({ query: routeQuery }),
}));

vi.mock("~/services/bootstrap.api");
vi.mock("~/services/auth.api");
vi.mock("~/services/backups.api", () => ({
  downloadMasterKeyBlob: vi.fn(),
}));
vi.mock("~/utils/clipboard", () => ({
  copyText: vi.fn().mockResolvedValue(true),
}));

const VALID = {
  setupToken: "dbs_setup",
  email: "a@b.c",
  password: "longenoughpw1",
  confirmPassword: "longenoughpw1",
};

function fill(c: ReturnType<typeof useSetupController>): void {
  c.setupToken.value = VALID.setupToken;
  c.email.value = VALID.email;
  c.password.value = VALID.password;
  c.confirmPassword.value = VALID.confirmPassword;
}

beforeEach(() => {
  freshPinia();
  routerPush.mockReset();
  routerReplace.mockReset();
  vi.mocked(bootstrapApi.bootstrapAdmin).mockReset();
  for (const key of Object.keys(routeQuery)) delete routeQuery[key];
});

describe("useSetupController", () => {
  it("pre-fills the setup token from the ?token= query and strips it from the URL", () => {
    routeQuery.token = "setup_first-run-token";
    routeQuery.other = "kept";
    const c = useSetupController();
    expect(c.setupToken.value).toBe("setup_first-run-token");
    expect(c.tokenFromLink).toBe(true);
    expect(routerReplace).toHaveBeenCalledTimes(1);
    expect(routerReplace).toHaveBeenCalledWith({ query: { other: "kept" } });
  });

  it("ignores a missing or non-string token query param", () => {
    routeQuery.token = ["setup_array"];
    const c = useSetupController();
    expect(c.setupToken.value).toBe("");
    expect(c.tokenFromLink).toBe(false);
    expect(routerReplace).not.toHaveBeenCalled();
  });
  it("prefills email and token, removing both in one replacement", () => {
    routeQuery.token = "setup_first-run-token";
    routeQuery.email = "  ops+cloud@dopbase.com  ";
    routeQuery.other = "kept";
    const c = useSetupController();
    expect(c.setupToken.value).toBe("setup_first-run-token");
    expect(c.email.value).toBe("ops+cloud@dopbase.com");
    expect(routerReplace).toHaveBeenCalledTimes(1);
    expect(routerReplace).toHaveBeenCalledWith({ query: { other: "kept" } });
    expect(bootstrapApi.bootstrapAdmin).not.toHaveBeenCalled();
  });

  it.each([undefined, null, "", "  ", ["one@dopbase.com", "two@dopbase.com"]])(
    "ignores an absent, blank or repeated email: %s",
    (value) => {
      routeQuery.email = value;
      const c = useSetupController();
      expect(c.email.value).toBe("");
      expect(routerReplace).not.toHaveBeenCalled();
    },
  );

  function withPrefilledEmail(
    value: string,
  ): ReturnType<typeof useSetupController> {
    routeQuery.email = value;
    const c = useSetupController();
    c.setupToken.value = VALID.setupToken;
    c.password.value = VALID.password;
    c.confirmPassword.value = VALID.confirmPassword;
    return c;
  }

  it("checks a prefilled email like a typed one", async () => {
    const c = withPrefilledEmail("invalid");
    await c.submit();
    expect(c.fieldErrors.value.email).toBe("Enter a valid email address.");
    expect(bootstrapApi.bootstrapAdmin).not.toHaveBeenCalled();
  });

  it("clears the email error once the operator fixes a prefilled email", async () => {
    vi.mocked(bootstrapApi.bootstrapAdmin).mockResolvedValueOnce({
      adminId: "usr_1",
      email: "edited@dopbase.com",
      csrfToken: "csrf_1",
    });
    const c = withPrefilledEmail("invalid");
    await c.submit();
    c.email.value = "edited@dopbase.com";
    await c.submit();
    expect(c.fieldErrors.value.email).toBeUndefined();
  });

  it("blocks empty submissions with field errors", async () => {
    const c = useSetupController();
    c.confirmPassword.value = "typed-only-here";
    await c.submit();
    expect(c.fieldErrors.value).toEqual({
      setupToken: "Paste the setup token printed by the server.",
      email: "Enter an email address.",
      password: `Use at least ${MIN_PASSWORD_LENGTH} characters.`,
      confirmPassword: "Passwords do not match.",
    });
    expect(bootstrapApi.bootstrapAdmin).not.toHaveBeenCalled();
  });

  it(`requires at least ${MIN_PASSWORD_LENGTH} characters`, async () => {
    const c = useSetupController();
    fill(c);
    c.password.value = "short";
    c.confirmPassword.value = "short";
    await c.submit();
    expect(c.fieldErrors.value.password).toContain("at least");
  });

  it("requires matching password confirmation", async () => {
    const c = useSetupController();
    fill(c);
    c.confirmPassword.value = "different-password";
    await c.submit();
    expect(c.fieldErrors.value.confirmPassword).toBe("Passwords do not match.");
    expect(c.passwordsMatch.value).toBe(false);
  });

  async function withKitKey(
    byte = 1,
  ): Promise<ReturnType<typeof useSetupController>> {
    vi.mocked(bootstrapApi.bootstrapAdmin).mockResolvedValueOnce({
      adminId: "usr_1",
      email: "a@b.c",
      csrfToken: "csrf_1",
    });
    vi.mocked(backupsApi.downloadMasterKeyBlob).mockResolvedValueOnce(
      new Blob([new Uint8Array(32).fill(byte)]),
    );
    const c = useSetupController();
    fill(c);
    c.email.value = "Root@Dopbase.com";
    await c.submit();
    await new Promise((resolve) => setTimeout(resolve));
    return c;
  }

  it("claims the server with the trimmed, lower-cased email", async () => {
    vi.mocked(bootstrapApi.bootstrapAdmin).mockResolvedValueOnce({
      adminId: "usr_1",
      email: "a@b.c",
      csrfToken: "csrf_1",
    });
    const c = useSetupController();
    fill(c);
    c.email.value = "  A@B.C  ";
    await c.submit();
    expect(bootstrapApi.bootstrapAdmin).toHaveBeenCalledWith({
      setupToken: "dbs_setup",
      email: "a@b.c",
      password: VALID.password,
    });
  });

  it("asks for the recovery kit before the console", async () => {
    const c = await withKitKey();
    expect(c.step.value).toBe("recovery");
    expect(routerPush).not.toHaveBeenCalled();
  });

  it("reads the master key as hex once the server is claimed", async () => {
    const c = await withKitKey(0xab);
    expect(c.masterKey.value).toBe("ab".repeat(32));
  });

  it("hides the key until root reveals it", async () => {
    const c = await withKitKey(0xab);
    expect(c.shownKey.value).toBe(Array(8).fill("••••••••").join("-"));
    c.keyRevealed.value = true;
    expect(c.shownKey.value).toBe(Array(8).fill("abababab").join("-"));
  });

  it("keeps Continue off until the kit is stored", async () => {
    const c = await withKitKey();
    expect(c.canContinue.value).toBe(false);
    c.kitStored.value = true;
    expect(c.canContinue.value).toBe(true);
  });

  it("opens projects when root finishes", async () => {
    const c = useSetupController();
    await c.finish();
    expect(routerPush).toHaveBeenCalledWith({ name: "projects" });
  });

  it("downloads the kit with the key and root's email as a text file", async () => {
    const { createObjectURL, revokeObjectURL } = URL;
    onTestFinished(() => {
      Object.assign(URL, { createObjectURL, revokeObjectURL });
    });
    let kit: Blob | null = null;
    Object.assign(URL, {
      createObjectURL: (blob: Blob) => {
        kit = blob;
        return "blob:kit";
      },
      revokeObjectURL: vi.fn(),
    });
    let saved: { href: string; download: string } | null = null;
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        saved = { href: this.href, download: this.download };
      });
    onTestFinished(() => click.mockRestore());
    const c = await withKitKey();
    c.downloadKit();
    expect(saved).toEqual({
      href: "blob:kit",
      download: recoveryKitFileName(window.location.host),
    });
    const text = await kit!.text();
    expect(text).toContain(`\n${"01".repeat(32)}\n`);
    expect(text).toContain("Root account: root@dopbase.com");
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:kit");
    expect(c.kitDownloaded.value).toBe(true);
  });

  it("copies the full key, not the masked one", async () => {
    const c = await withKitKey();
    await c.copyKey();
    expect(copyText).toHaveBeenCalledWith("01".repeat(32));
  });

  it("offers a retry, and a way past, when the key can't be read", async () => {
    vi.mocked(bootstrapApi.bootstrapAdmin).mockResolvedValueOnce({
      adminId: "usr_1",
      email: "a@b.c",
      csrfToken: "csrf_1",
    });
    vi.mocked(backupsApi.downloadMasterKeyBlob)
      .mockRejectedValueOnce(new Error(""))
      .mockResolvedValueOnce(new Blob([new Uint8Array(32)]));
    const c = useSetupController();
    fill(c);
    await c.submit();
    await new Promise((resolve) => setTimeout(resolve));
    expect(c.keyError.value).toBe(
      "Could not read the master key from the server.",
    );
    expect(c.canContinue.value).toBe(false);
    await c.loadRecoveryKey();
    expect(c.keyError.value).toBeNull();
    expect(c.masterKey.value).toHaveLength(64);
  });

  it("maps SETUP_TOKEN_INVALID to the token field", async () => {
    vi.mocked(bootstrapApi.bootstrapAdmin).mockRejectedValueOnce(
      new ApiError(401, { SETUP_TOKEN_INVALID: "bad token" }),
    );
    const c = useSetupController();
    fill(c);
    await c.submit();
    expect(c.fieldErrors.value.setupToken).toBe(
      "The setup token is invalid or already used.",
    );
    expect(c.formError.value).toBeNull();
  });

  it("maps conflicts to an already-set-up message", async () => {
    vi.mocked(bootstrapApi.bootstrapAdmin).mockRejectedValueOnce(
      new ApiError(409, { BOOTSTRAP_ALREADY_CLOSED: "done" }),
    );
    const c = useSetupController();
    fill(c);
    await c.submit();
    expect(c.formError.value).toContain("already been set up");
  });

  it.each([
    [
      new ApiError(422, { EMAIL_INVALID: "bad" }),
      "email",
      "Enter a valid email",
    ],
    [new ApiError(429, { RATE_LIMITED: "slow" }), "form", "Too many attempts"],
    [new Error("offline"), "form", "Setup failed. Check the token"],
  ])("explains a failed setup: %s", async (error, where, text) => {
    vi.mocked(bootstrapApi.bootstrapAdmin).mockRejectedValueOnce(error);
    const c = useSetupController();
    fill(c);
    await c.submit();
    const shown =
      where === "email" ? c.fieldErrors.value.email : c.formError.value;
    expect(shown).toContain(text);
  });

  it("refuses a password longer than the server allows", async () => {
    const c = useSetupController();
    fill(c);
    c.password.value = "x".repeat(MAX_PASSWORD_LENGTH + 1);
    c.confirmPassword.value = c.password.value;
    await c.submit();
    expect(c.fieldErrors.value.password).toContain(
      `at most ${MAX_PASSWORD_LENGTH}`,
    );
  });

  it("names how strong the password is", () => {
    const c = useSetupController();
    expect(c.strength.value).toBe("empty");
    c.password.value = "correct-horse-battery-staple-42";
    expect(c.strengthLabel.value).toBe("Strong");
  });

  it("does nothing on copy or download before the key is read", async () => {
    const c = useSetupController();
    await c.copyKey();
    c.downloadKit();
    expect(c.keyCopied.value).toBe(false);
    expect(c.kitDownloaded.value).toBe(false);
  });

  describe("restore mode", () => {
    beforeEach(() => {
      vi.mocked(bootstrapApi.bootstrapRestore).mockReset();
    });

    function chooseBackup(c: ReturnType<typeof useSetupController>): File {
      const file = new File(["dummy"], "backup.dop");
      c.onFileSelected(file);
      c.setupToken.value = "dbs_test-token";
      return file;
    }

    it("clears the chosen backup when the picker is emptied", () => {
      const c = useSetupController();
      chooseBackup(c);
      c.onFileSelected(null);
      expect(c.selectedFile.value).toBeNull();
    });

    it("asks for the setup token before restoring", async () => {
      const c = useSetupController();
      chooseBackup(c);
      c.setupToken.value = " ";
      await c.submitRestore();
      expect(c.restoreError.value).toContain("setup token");
      expect(bootstrapApi.bootstrapRestore).not.toHaveBeenCalled();
    });

    it("drops a typed key once a key file is chosen", () => {
      const c = useSetupController();
      c.masterKeyHex.value = "ab".repeat(32);
      c.onMasterKeyFileSelected(new File(["k"], "master.key"));
      expect(c.masterKeyHex.value).toBe("");
    });

    it("restores with the typed hex key, trimmed", async () => {
      vi.mocked(bootstrapApi.bootstrapRestore).mockResolvedValueOnce({
        message: "Backup restored successfully.",
        restored: true,
        key: "backup.dop",
        size: 1024,
      });
      const c = useSetupController();
      const file = chooseBackup(c);
      c.masterKeyHex.value = ` ${"ab".repeat(32)} `;
      await c.submitRestore();
      expect(bootstrapApi.bootstrapRestore).toHaveBeenCalledWith(
        file,
        "dbs_test-token",
        "ab".repeat(32),
      );
    });

    it("says on sign-in when the backup was upgraded", async () => {
      vi.mocked(bootstrapApi.bootstrapRestore).mockResolvedValueOnce({
        message: "Backup restored successfully.",
        restored: true,
        key: "backup.dop",
        size: 1024,
        upgrade: {} as never,
      });
      vi.mocked(bootstrapApi.fetchBootstrapStatus).mockResolvedValueOnce({
        state: "ready",
      });
      const c = useSetupController();
      chooseBackup(c);
      await c.submitRestore();
      expect(routerPush).toHaveBeenCalledWith({
        name: "login",
        query: { notice: "backup-upgraded" },
      });
    });

    it.each([
      [
        new ApiError(400, { INVALID_MASTER_KEY: "bad" }),
        "master key is invalid",
      ],
      [new ApiError(409, { BOOTSTRAP_CLOSED: "done" }), "already been set up"],
      [new ApiError(429, { RATE_LIMITED: "slow" }), "Too many attempts"],
      [new ApiError(500, { INTERNAL: "Disk full." }), "Disk full."],
      [new Error("offline"), "unexpected error"],
    ])("explains a failed restore: %s", async (error, text) => {
      vi.mocked(bootstrapApi.bootstrapRestore).mockRejectedValueOnce(error);
      const c = useSetupController();
      chooseBackup(c);
      await c.submitRestore();
      expect(c.restoreError.value).toContain(text);
      expect(c.restoring.value).toBe(false);
    });

    it("puts a refused setup token on the token field", async () => {
      vi.mocked(bootstrapApi.bootstrapRestore).mockRejectedValueOnce(
        new ApiError(401, {
          SETUP_TOKEN_INVALID: "The setup token is invalid.",
        }),
      );
      const c = useSetupController();
      chooseBackup(c);
      await c.submitRestore();
      expect(c.fieldErrors.value.setupToken).toBe(
        "The setup token is invalid or already used.",
      );
      expect(c.restoreError.value).toBeNull();
    });

    it("drops the token error once a retry gets past the token", async () => {
      vi.mocked(bootstrapApi.bootstrapRestore)
        .mockRejectedValueOnce(
          new ApiError(401, { SETUP_TOKEN_INVALID: "invalid" }),
        )
        .mockRejectedValueOnce(
          new ApiError(400, { BACKUP_DECRYPT_FAILED: "decryption failed" }),
        );
      const c = useSetupController();
      chooseBackup(c);
      await c.submitRestore();
      await c.submitRestore();
      expect(c.fieldErrors.value.setupToken).toBeUndefined();
      expect(c.restoreError.value).toContain("Failed to decrypt");
    });

    it("keeps the token error while the refused token is emptied", async () => {
      vi.mocked(bootstrapApi.bootstrapRestore).mockRejectedValueOnce(
        new ApiError(401, { SETUP_TOKEN_INVALID: "invalid" }),
      );
      const c = useSetupController();
      chooseBackup(c);
      await c.submitRestore();
      c.setupToken.value = "";
      await c.submitRestore();
      expect(c.fieldErrors.value.setupToken).toBe(
        "The setup token is invalid or already used.",
      );
      expect(c.restoreError.value).toBe(
        "Enter the setup token printed by the server.",
      );
    });

    it("refuses a file that isn't a .dop backup", () => {
      const c = useSetupController();
      c.onFileSelected(
        new File(["dummy"], "backup.zip", { type: "application/zip" }),
      );
      expect(c.selectedFile.value).toBeNull();
      expect(c.restoreError.value).toBe(
        "Please select a valid .dop backup file.",
      );
    });

    it("takes a .dop backup and clears an earlier file error", () => {
      const c = useSetupController();
      c.onFileSelected(new File(["dummy"], "backup.zip"));
      c.onFileSelected(new File(["dummy"], "backup.dop"));
      expect(c.selectedFile.value?.name).toBe("backup.dop");
      expect(c.restoreError.value).toBeNull();
    });

    it("accepts a backup whose name is in upper case", () => {
      const c = useSetupController();
      c.onFileSelected(new File(["dummy"], "BACKUP.DOP"));
      expect(c.restoreError.value).toBeNull();
      expect(c.selectedFile.value?.name).toBe("BACKUP.DOP");
    });

    it("requires a file before submitting restore", async () => {
      const c = useSetupController();
      await c.submitRestore();
      expect(c.restoreError.value).toContain("select a .dop");
      expect(bootstrapApi.bootstrapRestore).not.toHaveBeenCalled();
    });

    it.each([
      { label: "without a master key file", withKey: false },
      { label: "with a master key file", withKey: true },
    ])(
      "restores a backup $label and routes to login with a notice",
      async ({ withKey }) => {
        vi.mocked(bootstrapApi.bootstrapRestore).mockResolvedValueOnce({
          message: "Backup restored successfully.",
          restored: true,
          key: "backup.dop",
          size: 1024,
        });
        vi.mocked(bootstrapApi.fetchBootstrapStatus).mockResolvedValueOnce({
          state: "ready",
        });

        const c = useSetupController();
        const file = new File(["dummy"], "backup.dop", {
          type: "application/octet-stream",
        });
        const keyFile = new File(["keydata"], "master.key", {
          type: "application/octet-stream",
        });
        c.onFileSelected(file);
        c.setupToken.value = "dbs_test-token";
        if (withKey) c.onMasterKeyFileSelected(keyFile);

        await c.submitRestore();

        expect(bootstrapApi.bootstrapRestore).toHaveBeenCalledWith(
          file,
          "dbs_test-token",
          ...(withKey ? [keyFile] : []),
        );
        expect(routerPush).toHaveBeenCalledWith({
          name: "login",
          query: { notice: "backup-restored" },
        });
      },
    );

    it("handles decryption failure with clear message", async () => {
      vi.mocked(bootstrapApi.bootstrapRestore).mockRejectedValueOnce(
        new ApiError(400, { BACKUP_DECRYPT_FAILED: "decryption failed" }),
      );

      const c = useSetupController();
      const file = new File(["dummy"], "backup.dop", {
        type: "application/octet-stream",
      });
      c.onFileSelected(file);
      c.setupToken.value = "dbs_test-token";
      await c.submitRestore();

      expect(c.restoreError.value).toContain("Failed to decrypt");
    });
  });
});

describe("useSetupController edges", () => {
  it("shows no key before one is read", () => {
    const c = useSetupController();
    expect(c.shownKey.value).toBe("");
  });

  it("falls back to a plain failure for other server errors", async () => {
    vi.mocked(bootstrapApi.bootstrapAdmin).mockRejectedValueOnce(
      new ApiError(500, { INTERNAL_ERROR: "down" }),
    );
    const c = useSetupController();
    fill(c);
    await c.submit();
    expect(c.formError.value).toBe(
      "Setup failed. Check the token and try again.",
    );
  });

  function readyToRestore(): ReturnType<typeof useSetupController> {
    const c = useSetupController();
    c.onFileSelected(new File(["dummy"], "backup.dop"));
    c.setupToken.value = "dbs_test-token";
    return c;
  }

  it("ignores a second restore while one runs", async () => {
    vi.mocked(bootstrapApi.bootstrapRestore).mockReset();
    vi.mocked(bootstrapApi.bootstrapRestore).mockReturnValueOnce(
      new Promise(() => {}),
    );
    const c = readyToRestore();
    void c.submitRestore();
    await c.submitRestore();
    expect(bootstrapApi.bootstrapRestore).toHaveBeenCalledTimes(1);
  });

  it("words a restore error the server left empty", async () => {
    vi.mocked(bootstrapApi.bootstrapRestore).mockReset();
    vi.mocked(bootstrapApi.bootstrapRestore).mockRejectedValueOnce(
      new ApiError(500, {}, ""),
    );
    const c = readyToRestore();
    await c.submitRestore();
    expect(c.restoreError.value).toBe("Failed to restore backup.");
  });
});
