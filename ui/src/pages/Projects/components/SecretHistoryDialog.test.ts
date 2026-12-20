import { createApp, h, nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as secretsApi from "~/services/secrets.api";
import type {
  RollbackSecretResponse,
  SecretVersion,
  SecretVersionPage,
} from "~/services/secrets.api";
import { useReauthentication } from "~/composable";
import { installQueryLayer } from "~/tests/pinia";
import { saveBlob } from "~/utils/download";
import { REVEAL_SECONDS } from "./SecretsPanel.controller";
import SecretHistoryDialog from "./SecretHistoryDialog.vue";

vi.mock("~/services/secrets.api");
vi.mock("~/services/auth.api");
vi.mock("~/utils/download", () => ({ saveBlob: vi.fn() }));

const versions: SecretVersion[] = [
  {
    version: 3,
    changeType: "rolled_back",
    sourceVersion: 1,
    actorType: "admin",
    actorLabel: "admin@dopbase.com",
    createdAt: "2026-10-23T00:00:00Z",
    current: true,
    restorable: true,
  },
  {
    version: 2,
    changeType: "updated",
    sourceVersion: null,
    actorType: "admin",
    actorLabel: "admin@dopbase.com",
    createdAt: "2026-10-22T00:00:00Z",
    current: false,
    restorable: true,
    // This version was stored from a file.
    file: { name: "server.pem", encoding: "text", size: 1740 },
  },
  {
    version: 1,
    changeType: "legacy",
    sourceVersion: null,
    actorType: "system",
    actorLabel: null,
    createdAt: "2026-09-01T00:00:00Z",
    current: false,
    restorable: false,
  },
];

function page(nextBefore: number | null = null): SecretVersionPage {
  return { items: versions, nextBefore, retainedVersions: 20 };
}

let app: ReturnType<typeof createApp> | null = null;
const onRolledBack = vi.fn();
const onClose = vi.fn();

function mountDialog(): void {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({
    render: () =>
      h(SecretHistoryDialog, {
        environmentId: "env_1",
        secretKey: "API_KEY",
        onRolledBack,
        onClose,
      }),
  });
  installQueryLayer(app);
  app.mount(host);
}

async function mountLoaded(): Promise<void> {
  mountDialog();
  await vi.waitFor(() =>
    expect(document.querySelector('[data-testid="history-table"]')).not.toBe(
      null,
    ),
  );
}

function button(label: string): HTMLButtonElement | undefined {
  return (
    document.querySelector<HTMLButtonElement>(
      `button[aria-label="${label}"]`,
    ) ?? undefined
  );
}

function buttonWithText(text: string): HTMLButtonElement {
  return Array.from(document.querySelectorAll("button")).find((candidate) =>
    candidate.textContent?.trim().startsWith(text),
  )!;
}

function revealed(): HTMLElement | null {
  return document.querySelector('[data-testid="secret-revealed-value"]');
}

function revealsValue(
  value: string,
  file: SecretVersion["file"] = undefined,
): void {
  vi.mocked(secretsApi.revealSecretVersion).mockResolvedValue({
    key: "API_KEY",
    value,
    version: 2,
    ...(file ? { file } : {}),
  });
}

async function revealV2(): Promise<void> {
  button("Reveal v2")!.click();
  await vi.waitFor(() => expect(revealed()).not.toBeNull());
}

function rollbackResult(): RollbackSecretResponse {
  return {
    key: "API_KEY",
    version: 4,
    sourceVersion: 2,
    previousVersion: 3,
    createdAt: "2026-10-24T00:00:00Z",
    updatedAt: "2026-10-24T00:00:00Z",
  };
}

async function askRollbackToV2(): Promise<void> {
  button("Roll back to v2")!.click();
  await nextTick();
}

function confirmRollback(): void {
  document
    .querySelector<HTMLButtonElement>(
      '[data-testid="rollback-confirm-button"]',
    )!
    .click();
}

beforeEach(() => {
  useReauthentication().dismiss();
  vi.mocked(secretsApi.listSecretVersions).mockResolvedValue(page());
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("SecretHistoryDialog", () => {
  function row(version: number): Element {
    return document.querySelector(`[data-testid="history-row-${version}"]`)!;
  }

  it("marks the current version and the expired ones", async () => {
    await mountLoaded();

    expect(row(3).textContent).toContain("current");
    expect(row(1).textContent).toContain("expired");
    expect(row(2).textContent).not.toMatch(/current|expired/);
  });

  it("labels the change each version made", async () => {
    await mountLoaded();

    expect(row(3).textContent).toContain("Rolled back from v1");
    expect(row(1).textContent).toContain("Before history");
  });

  it("names the file only on a version stored from one", async () => {
    await mountLoaded();

    expect(
      document.querySelector('[data-testid="history-file-2"]')?.textContent,
    ).toContain("server.pem");
    expect(document.querySelector('[data-testid="history-file-3"]')).toBeNull();
  });

  it("offers reveal and roll back only on restorable versions that aren't current", async () => {
    await mountLoaded();

    expect(button("Roll back to v2")).toBeDefined();
    expect(button("Reveal v2")).toBeDefined();
    expect(button("Roll back to v3")).toBeUndefined();
    expect(button("Reveal v3")).toBeUndefined();
    expect(button("Roll back to v1")).toBeUndefined();
    expect(button("Reveal v1")).toBeUndefined();
  });

  it("asks for the value of the version clicked", async () => {
    revealsValue("old-value");
    await mountLoaded();

    await revealV2();

    expect(secretsApi.revealSecretVersion).toHaveBeenCalledWith(
      "env_1",
      "API_KEY",
      2,
    );
  });

  it("shows a revealed value in its row with its countdown", async () => {
    revealsValue("old-value");
    await mountLoaded();

    await revealV2();

    expect(revealed()?.textContent).toContain("old-value");
    expect(revealed()?.textContent).toContain(`${REVEAL_SECONDS}s`);
    expect(button("Hide v2")).toBeDefined();
    expect(button("Reveal v2")).toBeUndefined();
  });

  it("has no references switch on a revealed version", async () => {
    revealsValue("u=${DB_USER}");
    await mountLoaded();

    await revealV2();

    expect(
      document.querySelector('[data-testid="secret-show-references"]'),
    ).toBeNull();
  });

  it("shows a spinner on the version being revealed", async () => {
    vi.mocked(secretsApi.revealSecretVersion).mockReturnValueOnce(
      new Promise(() => {}),
    );
    await mountLoaded();

    button("Reveal v2")!.click();
    await nextTick();

    expect(button("Reveal v2")!.disabled).toBe(true);
    expect(
      document.querySelector('[data-testid="history-revealing-2"]'),
    ).not.toBeNull();
  });

  it("offers no download for a plain value", async () => {
    revealsValue("old-value");
    await mountLoaded();

    await revealV2();

    expect(
      document.querySelector('[data-testid="history-download"]'),
    ).toBeNull();
  });

  it("shows a revealed file version with its lines and offers the file", async () => {
    revealsValue("-----BEGIN CERTIFICATE-----\nMIIB\n", {
      name: "server.pem",
      encoding: "text",
      size: 33,
    });
    await mountLoaded();
    await revealV2();

    expect(revealed()?.querySelector("pre")?.textContent).toBe(
      "-----BEGIN CERTIFICATE-----\nMIIB\n",
    );
    expect(revealed()?.textContent).toContain("server.pem");

    document
      .querySelector<HTMLButtonElement>('[data-testid="history-download"]')!
      .click();
    expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), "server.pem");
  });

  it("asks to save the chosen version as the next one", async () => {
    await mountLoaded();

    await askRollbackToV2();

    expect(
      document.querySelector('[data-testid="rollback-confirm"]')?.textContent,
    ).toContain("Save the value from v2 as a new version, v4?");
  });

  it("rolls back against the current version and hands the result up", async () => {
    const result = rollbackResult();
    vi.mocked(secretsApi.rollbackSecret).mockResolvedValue(result);
    await mountLoaded();
    await askRollbackToV2();

    confirmRollback();

    await vi.waitFor(() => expect(onRolledBack).toHaveBeenCalledWith(result));
    expect(secretsApi.rollbackSecret).toHaveBeenCalledWith(
      "env_1",
      "API_KEY",
      2,
      3,
    );
  });

  it("offers to copy a binary file as base64", async () => {
    revealsValue("AAEC", { name: "key.bin", encoding: "base64", size: 3 });
    await mountLoaded();

    await revealV2();

    expect(button("Copy as base64")).toBeDefined();
  });

  it("hides a revealed value", async () => {
    revealsValue("old-value");
    await mountLoaded();
    await revealV2();

    button("Hide v2")!.click();
    await nextTick();

    expect(revealed()).toBeNull();
  });

  it("closes on Escape", async () => {
    await mountLoaded();

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

    expect(onClose).toHaveBeenCalledOnce();
  });

  it("stays open on Escape while a rollback runs", async () => {
    vi.mocked(secretsApi.rollbackSecret).mockReturnValue(new Promise(() => {}));
    await mountLoaded();
    await askRollbackToV2();
    confirmRollback();
    await nextTick();

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

    expect(onClose).not.toHaveBeenCalled();
  });

  it("keeps the dialog and says why when a rollback fails", async () => {
    vi.mocked(secretsApi.rollbackSecret).mockRejectedValue(new Error("down"));
    await mountLoaded();
    await askRollbackToV2();

    confirmRollback();

    await vi.waitFor(() =>
      expect(
        document.querySelector('[data-testid="rollback-confirm"]')?.textContent,
      ).toContain("Could not roll back."),
    );
    expect(onRolledBack).not.toHaveBeenCalled();
  });

  it("closes the rollback question from Cancel", async () => {
    await mountLoaded();
    await askRollbackToV2();

    buttonWithText("Cancel").click();
    await nextTick();

    expect(
      document.querySelector('[data-testid="rollback-confirm"]'),
    ).toBeNull();
    expect(secretsApi.rollbackSecret).not.toHaveBeenCalled();
  });

  it("says what a rollback did", async () => {
    vi.mocked(secretsApi.rollbackSecret).mockResolvedValue(rollbackResult());
    await mountLoaded();
    await askRollbackToV2();

    confirmRollback();

    await vi.waitFor(() =>
      expect(
        document.querySelector('[data-testid="history-notice"]')?.textContent,
      ).toContain("Rolled back to v2. Now at v4."),
    );
  });

  it("says why a reveal failed", async () => {
    vi.mocked(secretsApi.revealSecretVersion).mockRejectedValue(
      new Error("down"),
    );
    await mountLoaded();

    button("Reveal v2")!.click();

    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(
        "Could not reveal that version.",
      ),
    );
  });

  it("shows a dash for a system change with no name", async () => {
    await mountLoaded();

    const byCell = document.querySelector(
      '[data-testid="history-row-1"] td:nth-child(3)',
    );
    expect(byCell?.textContent?.trim()).toBe("-");
  });

  it("loads older versions from where the list stops", async () => {
    vi.mocked(secretsApi.listSecretVersions).mockResolvedValue(page(1));
    await mountLoaded();

    buttonWithText("Load older").click();

    await vi.waitFor(() =>
      expect(secretsApi.listSecretVersions).toHaveBeenLastCalledWith(
        "env_1",
        "API_KEY",
        expect.objectContaining({ before: 1 }),
      ),
    );
  });

  it("shows placeholder rows while the history loads", async () => {
    vi.mocked(secretsApi.listSecretVersions).mockReturnValue(
      new Promise(() => {}),
    );
    mountDialog();
    await nextTick();

    expect(
      document.querySelectorAll(
        '[data-testid="secret-history"] .animate-pulse',
      ),
    ).toHaveLength(3);
    expect(document.querySelector('[data-testid="history-table"]')).toBeNull();
  });

  it("says the history failed to load and tries again", async () => {
    vi.mocked(secretsApi.listSecretVersions).mockRejectedValueOnce(
      new Error("down"),
    );
    mountDialog();
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(
        "Could not load the history.",
      ),
    );

    buttonWithText("Try again").click();

    await vi.waitFor(() =>
      expect(
        document.querySelector('[data-testid="history-table"]'),
      ).not.toBeNull(),
    );
  });
});
