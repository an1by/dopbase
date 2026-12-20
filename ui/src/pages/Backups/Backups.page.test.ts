/* eslint-disable vue/one-component-per-file */
import { createApp, defineComponent, h } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as backupsApi from "~/services/backups.api";
import { freshPinia, installQueryLayer } from "~/tests/pinia";
import { settle, signInAs } from "~/tests/people";

vi.mock("vue-router", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("~/services/backups.api", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("~/services/backups.api")>();
  return {
    upgradeSummary: actual.upgradeSummary,
    fetchBackups: vi.fn(),
    createBackup: vi.fn(),
    uploadBackup: vi.fn(),
    restoreBackup: vi.fn(),
    deleteBackup: vi.fn(),
    downloadBackupUrl: vi.fn(() => "/api/v1/backups/file"),
    downloadMasterKeyBlob: vi.fn(),
  };
});
vi.mock("~/utils/download");
vi.mock("~/layouts", async () => {
  const { defineComponent: define, h: render } = await import("vue");
  return {
    DashboardLayout: define({
      setup(_, { slots }) {
        return () => render("div", slots.default?.());
      },
    }),
  };
});

import BackupsPage from "./Backups.page.vue";

const nightly: backupsApi.BackupItem = {
  key: "nightly.dop",
  size: 2048,
  createdAt: "2026-09-05T10:00:00Z",
};

let app: ReturnType<typeof createApp> | null = null;

async function mountPage(): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(BackupsPage) });
  installQueryLayer(app);
  app.component(
    "RouterLink",
    defineComponent({
      props: { to: { type: [Object, String], required: true } },
      setup(_, { slots, attrs }) {
        return () => h("a", { ...attrs, href: "#" }, slots.default?.());
      },
    }),
  );
  app.mount(host);
  await settle();
  return host;
}

/** The first visible button whose text is `text`. */
function button(
  text: string,
  root: ParentNode = document.body,
): HTMLButtonElement {
  const match = Array.from(
    root.querySelectorAll<HTMLButtonElement>("button"),
  ).find((element) => element.textContent?.trim() === text);
  if (!match) throw new Error(`No button "${text}"`);
  return match;
}

function dialog(): HTMLElement | null {
  return document.body.querySelector('[role="dialog"]');
}

async function type(input: HTMLInputElement, value: string): Promise<void> {
  input.value = value;
  input.dispatchEvent(new Event("input"));
  await settle();
}

async function pickFile(input: HTMLInputElement, file: File): Promise<void> {
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  input.dispatchEvent(new Event("change"));
  await settle();
}

async function pickEmpty(input: HTMLInputElement): Promise<void> {
  Object.defineProperty(input, "files", { value: [], configurable: true });
  input.dispatchEvent(new Event("change"));
  await settle();
}

async function openUpload(): Promise<HTMLElement> {
  const host = await mountPage();
  host
    .querySelector<HTMLButtonElement>('[data-testid="upload-backup"]')!
    .click();
  await settle();
  return host;
}

function buttonTexts(): string[] {
  return Array.from(dialog()!.querySelectorAll("button")).map(
    (element) => element.textContent?.trim() ?? "",
  );
}

function fileInputs(): HTMLInputElement[] {
  return Array.from(
    dialog()!.querySelectorAll<HTMLInputElement>('input[type="file"]'),
  );
}

/** Opens the ⋯ menu of the row at `index` and picks `item`. */
async function rowAction(index: number, item: string): Promise<void> {
  document.body
    .querySelectorAll<HTMLButtonElement>(
      '[aria-label="Actions for nightly.dop"]',
    )
    [index]!.click();
  await settle();
  button(item).click();
  await settle();
}

beforeEach(() => {
  freshPinia();
  signInAs(["instance.view", "instance.backup"]);
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("Backups page", () => {
  it("shows a skeleton while the list loads", async () => {
    vi.mocked(backupsApi.fetchBackups).mockReturnValue(new Promise(() => {}));
    const host = await mountPage();

    expect(
      host.querySelector('[data-testid="backups-skeleton"]'),
    ).not.toBeNull();
  });

  it("says when there are no backups yet", async () => {
    vi.mocked(backupsApi.fetchBackups).mockResolvedValue([]);
    const host = await mountPage();

    expect(host.querySelector('[data-testid="backups-empty"]')).toBeInstanceOf(
      HTMLElement,
    );
    expect(host.querySelector('[data-testid="backups-table"]')).toBeNull();
  });

  it("says when the list could not load", async () => {
    vi.mocked(backupsApi.fetchBackups).mockRejectedValue(new Error("down"));
    const host = await mountPage();

    expect(host.textContent).toContain("Could not load the list of backups.");
    expect(host.querySelector('[data-testid="backups-empty"]')).toBeNull();
  });

  it("lists backups as rows and cards", async () => {
    vi.mocked(backupsApi.fetchBackups).mockResolvedValue([nightly]);
    const host = await mountPage();

    expect(host.querySelectorAll('[data-testid="backup-row"]')).toHaveLength(1);
    expect(
      host.querySelector('[data-testid="backups-cards"]')?.textContent,
    ).toContain("nightly.dop");
  });

  it("downloads from the table and the card menus", async () => {
    vi.mocked(backupsApi.fetchBackups).mockResolvedValue([nightly]);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await mountPage();

    await rowAction(0, "Download");
    await rowAction(1, "Download");

    expect(backupsApi.downloadBackupUrl).toHaveBeenNthCalledWith(
      1,
      "nightly.dop",
    );
    expect(backupsApi.downloadBackupUrl).toHaveBeenNthCalledWith(
      2,
      "nightly.dop",
    );
  });

  it("restores a backup after typing RESTORE", async () => {
    vi.mocked(backupsApi.fetchBackups).mockResolvedValue([nightly]);
    vi.mocked(backupsApi.restoreBackup).mockResolvedValue();
    await mountPage();

    await rowAction(0, "Restore");
    expect(dialog()?.textContent).toContain("Everything in nightly.dop");
    await type(dialog()!.querySelector("input")!, "RESTORE");
    button("Restore").click();
    await settle();

    expect(backupsApi.restoreBackup).toHaveBeenCalledWith("nightly.dop");
    expect(document.body.textContent).toContain(
      'System restored successfully from "nightly.dop".',
    );
  });

  it("closes the restore dialog from the card menu without restoring", async () => {
    vi.mocked(backupsApi.fetchBackups).mockResolvedValue([nightly]);
    await mountPage();

    await rowAction(1, "Restore");
    button("Cancel").click();
    await settle();

    expect(dialog()).toBeNull();
    expect(backupsApi.restoreBackup).not.toHaveBeenCalled();
  });

  it("deletes a backup after typing its name", async () => {
    vi.mocked(backupsApi.fetchBackups).mockResolvedValue([nightly]);
    vi.mocked(backupsApi.deleteBackup).mockResolvedValue();
    await mountPage();

    await rowAction(0, "Delete backup");
    expect(dialog()?.textContent).toContain("Delete nightly.dop?");
    await type(dialog()!.querySelector("input")!, "nightly.dop");
    button("Delete backup", dialog()!).click();
    await settle();

    expect(backupsApi.deleteBackup).toHaveBeenCalledWith("nightly.dop");
    expect(document.body.textContent).toContain(
      'Backup "nightly.dop" was deleted.',
    );
  });

  it("cancels a delete from the card menu", async () => {
    vi.mocked(backupsApi.fetchBackups).mockResolvedValue([nightly]);
    await mountPage();

    await rowAction(1, "Delete backup");
    button("Cancel").click();
    await settle();

    expect(dialog()).toBeNull();
    expect(backupsApi.deleteBackup).not.toHaveBeenCalled();
  });

  it("creates a backup with a custom name", async () => {
    vi.mocked(backupsApi.fetchBackups).mockResolvedValue([]);
    vi.mocked(backupsApi.createBackup).mockResolvedValue({
      ...nightly,
      key: "before-upgrade.dop",
    });
    const host = await mountPage();

    host
      .querySelector<HTMLButtonElement>('[data-testid="create-backup"]')!
      .click();
    await settle();
    await type(dialog()!.querySelector("input")!, "before-upgrade");
    dialog()!.querySelector("form")!.dispatchEvent(new Event("submit"));
    await settle();

    expect(backupsApi.createBackup).toHaveBeenCalledWith("before-upgrade");
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      'Backup "before-upgrade.dop" was created successfully.',
    );
  });

  it("cancels the create modal", async () => {
    vi.mocked(backupsApi.fetchBackups).mockResolvedValue([]);
    const host = await mountPage();

    host
      .querySelector<HTMLButtonElement>('[data-testid="create-backup"]')!
      .click();
    await settle();
    button("Cancel").click();
    await settle();

    expect(dialog()).toBeNull();
  });

  it("opens the .dop file picker from Choose a .dop file", async () => {
    vi.mocked(backupsApi.fetchBackups).mockResolvedValue([]);
    await openUpload();
    const click = vi
      .spyOn(HTMLInputElement.prototype, "click")
      .mockImplementation(() => {});

    button("Choose a .dop file").click();

    expect(click.mock.contexts).toEqual([fileInputs()[0]]);
  });

  it("opens the key file picker from Choose master.key", async () => {
    vi.mocked(backupsApi.fetchBackups).mockResolvedValue([]);
    await openUpload();
    const click = vi
      .spyOn(HTMLInputElement.prototype, "click")
      .mockImplementation(() => {});

    button("Choose master.key").click();

    expect(click.mock.contexts).toEqual([fileInputs()[1]]);
  });

  it("names the key file picked", async () => {
    vi.mocked(backupsApi.fetchBackups).mockResolvedValue([]);
    await openUpload();

    await pickFile(fileInputs()[1]!, new File(["key"], "master.key"));

    expect(dialog()?.textContent).toContain("master.key (");
    expect(buttonTexts()).toContain("Change key file");
  });

  it("uploads a backup with a master key file", async () => {
    vi.mocked(backupsApi.fetchBackups).mockResolvedValue([]);
    vi.mocked(backupsApi.uploadBackup).mockResolvedValue(nightly);
    await openUpload();
    const file = new File(["data"], "nightly.dop");
    const key = new File(["key"], "master.key");
    await pickFile(fileInputs()[0]!, file);
    await pickFile(fileInputs()[1]!, key);

    button("Upload", dialog()!).click();
    await settle();

    expect(backupsApi.uploadBackup).toHaveBeenCalledWith(file, key);
  });

  it("says the backup was uploaded, as a success", async () => {
    vi.mocked(backupsApi.fetchBackups).mockResolvedValue([]);
    vi.mocked(backupsApi.uploadBackup).mockResolvedValue(nightly);
    const host = await openUpload();
    await pickFile(fileInputs()[0]!, new File(["data"], "nightly.dop"));

    button("Upload", dialog()!).click();
    await settle();

    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      'Backup "nightly.dop" was uploaded and verified.',
    );
  });

  it("uploads with a pasted hex key, trimmed", async () => {
    vi.mocked(backupsApi.fetchBackups).mockResolvedValue([]);
    vi.mocked(backupsApi.uploadBackup).mockResolvedValue(nightly);
    await openUpload();
    const file = new File(["data"], "nightly.dop");
    await pickFile(fileInputs()[0]!, file);
    await type(
      dialog()!.querySelector<HTMLInputElement>('input[name="keyHex"]')!,
      " abc123 ",
    );

    button("Upload", dialog()!).click();
    await settle();

    expect(backupsApi.uploadBackup).toHaveBeenCalledWith(file, "abc123");
  });

  it("sums up what upgrading an old backup changed", async () => {
    vi.mocked(backupsApi.fetchBackups).mockResolvedValue([]);
    vi.mocked(backupsApi.uploadBackup).mockResolvedValue({
      ...nightly,
      upgrade: {
        upgradedFrom: "0.1.4",
        tables: {},
        dropped: [],
        changed: [],
        archivedAuditRecords: 0,
      },
    });
    const host = await openUpload();
    await pickFile(fileInputs()[0]!, new File(["data"], "nightly.dop"));

    button("Upload", dialog()!).click();
    await settle();

    expect(host.textContent).toContain("upgraded: 0 rows left out");
  });

  it("keeps the picked files when a later pick comes back empty", async () => {
    vi.mocked(backupsApi.fetchBackups).mockResolvedValue([]);
    await openUpload();
    const [backupInput, keyInput] = fileInputs();
    await pickFile(backupInput!, new File(["data"], "nightly.dop"));
    await pickFile(keyInput!, new File(["key"], "master.key"));

    await pickEmpty(backupInput!);
    await pickEmpty(keyInput!);

    expect(buttonTexts()).toContain("Change key file");
    expect(buttonTexts().some((text) => text.startsWith("nightly.dop"))).toBe(
      true,
    );
  });

  it("shows why the upload failed", async () => {
    vi.mocked(backupsApi.fetchBackups).mockResolvedValue([]);
    vi.mocked(backupsApi.uploadBackup).mockRejectedValue(
      new Error("Wrong master key."),
    );
    const host = await openUpload();
    await pickFile(fileInputs()[0]!, new File(["data"], "nightly.dop"));

    button("Upload", dialog()!).click();
    await settle();

    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain(
      "Wrong master key.",
    );
    expect(host.querySelector('[role="status"]')).toBeNull();
  });

  it("closes the upload modal with Cancel without uploading", async () => {
    vi.mocked(backupsApi.fetchBackups).mockResolvedValue([]);
    await openUpload();
    await pickFile(fileInputs()[0]!, new File(["data"], "nightly.dop"));

    button("Cancel").click();
    await settle();

    expect(dialog()).toBeNull();
    expect(backupsApi.uploadBackup).not.toHaveBeenCalled();
  });

  it("says why the master key didn't download, as an error", async () => {
    vi.mocked(backupsApi.fetchBackups).mockResolvedValue([]);
    vi.mocked(backupsApi.downloadMasterKeyBlob).mockRejectedValue(
      new Error("Not allowed."),
    );
    const host = await mountPage();

    button("Download master key").click();
    await settle();

    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Not allowed.",
    );
  });
});
