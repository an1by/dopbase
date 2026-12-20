import { createApp, h, nextTick, reactive } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reaches, type Level } from "~/services/access.api";
import type { FilledInValue, SecretFile, SecretMetadata } from "~/services";
import { COPY_BLOCKED } from "./SecretKeySelection.controller";

const clipboard = vi.hoisted(() => ({
  copyText: vi.fn<(value: string) => Promise<boolean>>(async () => true),
}));
vi.mock("~/utils/clipboard", () => clipboard);

import SecretsTable from "./SecretsTable.vue";

/** What the panel hands the table. A test changes it as the panel would. */
const state = reactive({
  secrets: [] as SecretMetadata[],
  filter: "",
  environmentId: "env_1",
  referenceKeys: null as ReadonlySet<string> | null,
  copiedKey: null as string | null,
  revealedKey: null as string | null,
  revealingKey: null as string | null,
  revealedValue: null as string | null,
  revealedFile: null as SecretFile | null,
  showReferences: false,
  revealedResolved: null as FilledInValue | null,
  resolvingReferences: false,
});

/** One spy per event the table sends up. */
const events = {
  reveal: vi.fn(),
  hide: vi.fn(),
  downloadRevealed: vi.fn(),
  downloadFile: vi.fn(),
  copyValue: vi.fn(),
  history: vi.fn(),
  edit: vi.fn(),
  delete: vi.fn(),
  setShowReferences: vi.fn(),
  copyError: vi.fn(),
};

let app: ReturnType<typeof createApp> | null = null;

function render(level?: Level) {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({
    render: () =>
      h(SecretsTable, {
        // The panel's controller filters the rows before they come down.
        secrets: state.secrets.filter((secret) =>
          secret.key.includes(state.filter),
        ),
        filter: state.filter,
        environmentId: state.environmentId,
        canRead: !level || reaches(level, "read"),
        canWrite: !level || reaches(level, "write"),
        referenceKeys: state.referenceKeys,
        copiedKey: state.copiedKey,
        revealedKey: state.revealedKey,
        revealingKey: state.revealingKey,
        revealedValue: state.revealedValue,
        revealedFile: state.revealedFile,
        revealCountdown: "28s",
        showReferences: state.showReferences,
        revealedResolved: state.revealedResolved,
        resolvingReferences: state.resolvingReferences,
        onReveal: events.reveal,
        onHide: events.hide,
        onDownloadRevealed: events.downloadRevealed,
        onDownloadFile: events.downloadFile,
        onCopyValue: events.copyValue,
        onHistory: events.history,
        onEdit: events.edit,
        onDelete: events.delete,
        "onUpdate:showReferences": events.setShowReferences,
        onCopyError: events.copyError,
      }),
  });
  app.mount(host);
  return host;
}

function button(text: string): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === text,
  );
}

const API_KEY: SecretMetadata = {
  key: "API_KEY",
  version: 3,
  createdAt: "2026-10-01T00:00:00Z",
  updatedAt: "2026-10-23T00:00:00Z",
};
const TLS_CERT = {
  ...API_KEY,
  key: "TLS_CERT",
  version: 2,
  file: { name: "server.pem", encoding: "text", size: 1740 },
} satisfies SecretMetadata;
const ANDROID_KEYSTORE = {
  ...API_KEY,
  key: "ANDROID_KEYSTORE",
  version: 1,
  file: { name: "release.jks", encoding: "base64", size: 2355 },
} satisfies SecretMetadata;

function row(key: string): HTMLElement {
  return document.querySelector<HTMLElement>(
    `[data-testid="secret-row"][data-key="${key}"]`,
  )!;
}

function menuLabels(menu: HTMLElement): (string | undefined)[] {
  return Array.from(menu.querySelectorAll('[role="menuitem"]')).map((item) =>
    item.textContent?.trim(),
  );
}

async function openRowMenu(key: string): Promise<HTMLElement> {
  document
    .querySelector<HTMLButtonElement>(
      `button[aria-label="Actions for ${key}"]`,
    )!
    .click();
  await nextTick();
  return document.querySelector<HTMLElement>('[role="menu"]')!;
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  Object.assign(state, {
    secrets: [],
    filter: "",
    environmentId: "env_1",
    referenceKeys: null,
    copiedKey: null,
    revealedKey: null,
    revealingKey: null,
    revealedValue: null,
    revealedFile: null,
    showReferences: false,
    revealedResolved: null,
    resolvingReferences: false,
  });
  for (const spy of Object.values(events)) spy.mockClear();
  clipboard.copyText.mockClear();
  clipboard.copyText.mockResolvedValue(true);
  vi.restoreAllMocks();
});

const menuItem = (menu: HTMLElement, label: string) =>
  Array.from(
    menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
  ).find((item) => item.textContent?.trim() === label);

describe("SecretsTable rows", () => {
  it("lists the row actions, delete last", async () => {
    state.secrets = [API_KEY] as never;
    render();
    await nextTick();

    const menu = await openRowMenu("API_KEY");

    expect(
      Array.from(menu.querySelectorAll('[role="menuitem"]')).map((item) =>
        item.textContent?.trim(),
      ),
    ).toEqual(["Reveal", "Copy value", "History", "Edit value", "Delete"]);
  });

  it("copies a value from the row menu", async () => {
    state.secrets = [API_KEY] as never;
    render();
    await nextTick();

    const menu = await openRowMenu("API_KEY");
    Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
      .find((item) => item.textContent?.trim() === "Copy value")!
      .click();

    expect(events.copyValue).toHaveBeenCalledWith("API_KEY");
  });

  /** Shows API_KEY's value as the controller holds it once revealed. */
  async function revealApiKey(value = "sk_live_example"): Promise<void> {
    state.secrets = [API_KEY] as never;
    render();
    await nextTick();
    state.revealedKey = "API_KEY";
    state.revealedValue = value;
    await nextTick();
  }

  it("asks to reveal a value when its mask is clicked", async () => {
    state.secrets = [API_KEY] as never;
    render();
    await nextTick();

    document
      .querySelector<HTMLButtonElement>('button[aria-label="Reveal API_KEY"]')!
      .click();

    expect(events.reveal).toHaveBeenCalledWith("API_KEY");
  });

  it("shows a spinner only on the row whose value is on its way", async () => {
    state.secrets = [API_KEY, { ...API_KEY, key: "OTHER" }] as never;
    render();
    await nextTick();

    state.revealingKey = "API_KEY";
    await nextTick();

    expect(
      Array.from(
        document.querySelectorAll('[data-testid="secret-revealing"]'),
      ).map((spinner) =>
        spinner.closest("[data-key]")?.getAttribute("data-key"),
      ),
    ).toEqual(["API_KEY"]);
  });

  it("offers no second reveal while a value is on its way", async () => {
    state.secrets = [API_KEY] as never;
    state.revealingKey = "API_KEY";
    render();
    await nextTick();

    expect(
      document.querySelector('button[aria-label="Reveal API_KEY"]'),
    ).toBeNull();
  });

  it("shows a revealed value in its own row, in place of the mask", async () => {
    await revealApiKey();

    expect(document.querySelectorAll("tbody tr")).toHaveLength(1);
    expect(
      row("API_KEY").querySelector('[data-testid="secret-revealed-text"]')
        ?.textContent,
    ).toBe("sk_live_example");
    expect(
      row("API_KEY").querySelector('button[aria-label="Reveal API_KEY"]'),
    ).toBeNull();
  });

  it("counts the characters of a revealed value", async () => {
    await revealApiKey();

    expect(
      row("API_KEY").querySelector('[data-testid="secret-revealed-length"]')
        ?.textContent,
    ).toContain("15 characters");
  });

  it("shows the time left on a revealed value", async () => {
    await revealApiKey();

    expect(
      row("API_KEY").querySelector('[data-testid="secret-revealed-hide"]')
        ?.textContent,
    ).toContain("28s");
  });

  it("hides a revealed value from its countdown", async () => {
    await revealApiKey();

    document
      .querySelector<HTMLButtonElement>('button[aria-label="Hide API_KEY"]')!
      .click();

    expect(events.hide).toHaveBeenCalledTimes(1);
  });

  it("offers no download for a revealed typed value", async () => {
    await revealApiKey();

    expect(
      row("API_KEY").querySelector('[data-testid="secret-revealed-download"]'),
    ).toBeNull();
  });

  it("says how many lines of a long value it shows", async () => {
    const json = JSON.stringify(
      Object.fromEntries(
        Array.from({ length: 30 }, (_, index) => [`key${index}`, index]),
      ),
      null,
      2,
    );

    await revealApiKey(json);

    expect(
      row("API_KEY").querySelector('[data-testid="secret-revealed-lines"]')
        ?.textContent,
    ).toContain("Showing 8 of 32 lines.");
  });

  async function withFileRows(): Promise<void> {
    state.secrets = [API_KEY, TLS_CERT, ANDROID_KEYSTORE] as never;
    render();
    await nextTick();
  }

  const fileChip = (key: string) =>
    row(key).querySelector('[data-testid="secret-file-chip"]')?.textContent;

  it("shows a file's name and size on its chip", async () => {
    await withFileRows();

    expect(fileChip("TLS_CERT")).toContain("server.pem");
    expect(fileChip("TLS_CERT")).toContain("1.7 KB");
  });

  it("marks only a binary file's chip as base64", async () => {
    await withFileRows();

    expect(fileChip("ANDROID_KEYSTORE")).toContain("base64");
    expect(fileChip("TLS_CERT")).not.toContain("base64");
  });

  it.each([
    [
      "TLS_CERT",
      [
        "Reveal",
        "Copy value",
        "Download file",
        "History",
        "Edit value",
        "Delete",
      ],
    ],
    [
      "ANDROID_KEYSTORE",
      ["Download file", "Copy as base64", "History", "Edit value", "Delete"],
    ],
  ])("lists the actions for %s", async (key, labels) => {
    await withFileRows();

    expect(menuLabels(await openRowMenu(key))).toEqual(labels);
  });

  it("downloads a binary file from its menu", async () => {
    await withFileRows();
    const menu = await openRowMenu("ANDROID_KEYSTORE");

    Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
      .find((item) => item.textContent?.trim() === "Download file")!
      .click();

    expect(events.downloadFile).toHaveBeenCalledWith("ANDROID_KEYSTORE");
  });

  const binaryTip = () =>
    row("ANDROID_KEYSTORE").querySelector(
      '[data-testid="secret-binary-tooltip"]',
    );
  const binaryChip = () =>
    row("ANDROID_KEYSTORE").querySelector<HTMLButtonElement>(
      '[data-testid="secret-binary-chip"]',
    )!;

  it("offers no reveal for a binary file", async () => {
    await withFileRows();

    expect(
      document.querySelector('button[aria-label="Reveal ANDROID_KEYSTORE"]'),
    ).toBeNull();
  });

  it("says why a binary file can't be revealed when its chip is clicked", async () => {
    await withFileRows();
    expect(binaryTip()).toBeNull();

    binaryChip().click();
    await nextTick();

    expect(binaryTip()).not.toBeNull();
    expect(events.reveal).not.toHaveBeenCalled();
  });

  it("closes the binary file note when its chip loses focus", async () => {
    await withFileRows();
    binaryChip().click();
    await nextTick();

    binaryChip().dispatchEvent(new Event("blur"));
    await nextTick();

    expect(binaryTip()).toBeNull();
  });

  it("asks to reveal a text file from its chip", async () => {
    await withFileRows();

    document
      .querySelector<HTMLButtonElement>('button[aria-label="Reveal TLS_CERT"]')!
      .click();

    expect(events.reveal).toHaveBeenCalledWith("TLS_CERT");
  });

  it("shows a spinner on a text file's chip while its content is on its way", async () => {
    await withFileRows();

    state.revealingKey = "TLS_CERT";
    await nextTick();

    expect(
      document
        .querySelector('button[aria-label="Reveal TLS_CERT"]')!
        .querySelector('[data-testid="secret-revealing"]'),
    ).not.toBeNull();
  });

  it("shows a spinner on a binary file's chip while it downloads", async () => {
    await withFileRows();

    state.revealingKey = "ANDROID_KEYSTORE";
    await nextTick();

    expect(
      row("ANDROID_KEYSTORE").querySelector('[data-testid="secret-revealing"]'),
    ).not.toBeNull();
  });

  /** Shows TLS_CERT's content as the controller holds it once revealed. */
  async function revealCertificate(): Promise<void> {
    await withFileRows();
    state.revealedKey = "TLS_CERT";
    state.revealedValue = "line 1\nline 2\n";
    state.revealedFile = TLS_CERT.file;
    await nextTick();
  }

  it("shows a revealed file's content under its name", async () => {
    await revealCertificate();
    const revealed = row("TLS_CERT").querySelector(
      '[data-testid="secret-revealed-value"]',
    )!;

    expect(revealed.querySelector("pre")?.textContent).toBe("line 1\nline 2\n");
    expect(
      revealed.querySelector('[data-testid="secret-file-chip"]')?.textContent,
    ).toContain("server.pem");
  });

  it("downloads a revealed file from its row", async () => {
    await revealCertificate();

    row("TLS_CERT")
      .querySelector<HTMLButtonElement>(
        '[data-testid="secret-revealed-download"]',
      )!
      .click();

    expect(events.downloadRevealed).toHaveBeenCalledTimes(1);
  });

  /** The Updated column, the last one before the menu. */
  function updatedCell(): HTMLElement {
    const cells = row("API_KEY").querySelectorAll("td");
    return cells[cells.length - 2]!;
  }

  it("puts the version in a badge", async () => {
    state.secrets = [API_KEY] as never;
    render();
    await nextTick();

    expect(updatedCell().textContent).toContain("v3");
  });

  it("shows how long ago a secret was updated", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-25T00:00:00Z"));
    try {
      state.secrets = [API_KEY] as never;
      render();
      await nextTick();

      expect(
        updatedCell()
          .querySelector('[data-testid="secret-updated"]')
          ?.textContent?.trim(),
      ).toBe("2d");
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers only what a reader can do", async () => {
    state.secrets = [API_KEY] as never;
    render("read");
    await nextTick();

    expect(menuLabels(await openRowMenu("API_KEY"))).toEqual([
      "Reveal",
      "Copy value",
      "History",
    ]);
  });

  it("shows a file's name to someone with names only, and nothing to open it", async () => {
    state.secrets = [API_KEY, TLS_CERT, ANDROID_KEYSTORE] as never;
    render("metadata");
    await nextTick();

    expect(row("API_KEY").textContent).toContain("Hidden");
    expect(
      row("TLS_CERT").querySelector('[data-testid="secret-file-chip"]')
        ?.textContent,
    ).toContain("server.pem");
    expect(
      document.querySelector('button[aria-label="Reveal TLS_CERT"]'),
    ).toBeNull();
    expect(menuLabels(await openRowMenu("ANDROID_KEYSTORE"))).toEqual([
      "History",
    ]);
  });

  it("says when no key matches the filter", async () => {
    state.secrets = [API_KEY] as never;
    state.filter = "NOPE";
    render();
    await nextTick();

    expect(
      document.querySelector('[data-testid="secrets-no-match"]')?.textContent,
    ).toContain("No keys match “NOPE”.");
  });
});

describe("SecretsTable row menu", () => {
  async function withRow(): Promise<void> {
    state.secrets = [API_KEY, TLS_CERT] as never;
    render();
    await nextTick();
  }

  it("reveals from the row menu", async () => {
    await withRow();

    menuItem(await openRowMenu("API_KEY"), "Reveal")!.click();

    expect(events.reveal).toHaveBeenCalledWith("API_KEY");
  });

  it("hides a revealed value from the row menu", async () => {
    await withRow();
    state.revealedKey = "API_KEY";
    state.revealedValue = "sk_live_1";
    await nextTick();

    menuItem(await openRowMenu("API_KEY"), "Hide")!.click();

    expect(events.hide).toHaveBeenCalledTimes(1);
  });

  it("downloads a file secret from its menu", async () => {
    await withRow();
    const menu = await openRowMenu("TLS_CERT");
    menuItem(menu, "Download file")!.click();
    expect(events.downloadFile).toHaveBeenCalledWith("TLS_CERT");
  });

  it("copies a text file's content from its menu", async () => {
    await withRow();
    menuItem(await openRowMenu("TLS_CERT"), "Copy value")!.click();
    expect(events.copyValue).toHaveBeenCalledWith("TLS_CERT");
  });

  it.each(["Reveal", "Copy value", "Download file"])(
    "disables %s while the row's value is on its way",
    async (label) => {
      await withRow();
      state.secrets = [{ ...TLS_CERT, key: "API_KEY" }] as never;
      state.revealingKey = "API_KEY";
      await nextTick();

      expect(menuItem(await openRowMenu("API_KEY"), label)!.disabled).toBe(
        true,
      );
    },
  );

  it("keeps another row's menu enabled while one value is on its way", async () => {
    await withRow();
    state.revealingKey = "TLS_CERT";
    await nextTick();

    expect(menuItem(await openRowMenu("API_KEY"), "Copy value")!.disabled).toBe(
      false,
    );
  });

  it.each([
    ["History", "history", "API_KEY"],
    ["Edit value", "edit", API_KEY],
    ["Delete", "delete", API_KEY],
  ] as const)(
    "asks for %s from the row menu",
    async (label, event, argument) => {
      await withRow();

      menuItem(await openRowMenu("API_KEY"), label)!.click();

      expect(events[event]).toHaveBeenCalledWith(argument);
    },
  );
});

describe("SecretsTable updated date", () => {
  async function withRow(): Promise<void> {
    state.secrets = [API_KEY, TLS_CERT] as never;
    render();
    await nextTick();
  }

  it("closes the full date when its time loses focus", async () => {
    await withRow();
    const time = row("API_KEY").querySelector<HTMLButtonElement>(
      'button[aria-label^="Updated"]',
    )!;
    time.click();
    await nextTick();
    expect(
      document.querySelector('[data-testid="secret-updated-tooltip"]'),
    ).not.toBeNull();

    time.dispatchEvent(new FocusEvent("blur"));
    await nextTick();
    expect(
      document.querySelector('[data-testid="secret-updated-tooltip"]'),
    ).toBeNull();
  });

  it("toggles the full date by clicking its time twice", async () => {
    state.secrets = [API_KEY] as never;
    render();
    await nextTick();
    const time = row("API_KEY").querySelector<HTMLButtonElement>(
      'button[aria-label^="Updated"]',
    )!;
    const tooltip = () =>
      document.querySelector('[data-testid="secret-updated-tooltip"]');

    time.click();
    await nextTick();
    expect(tooltip()?.textContent?.trim()).toBe(
      time.querySelector("time")!.title,
    );

    time.click();
    await nextTick();
    expect(tooltip()).toBeNull();
  });
});

describe("SecretsTable key names", () => {
  const LONG_KEY = "THIS_IS_PAYMENT_SECRETS_LONG_ITS_NOT_FIT_ON_TABLE_WIDTH";
  const keys = ["DATABASE_URL", "REDIS_URL", "STRIPE_KEY"];

  function withSecrets(names: string[]): void {
    state.secrets = names.map((key) => ({
      ...API_KEY,
      key,
    })) as never;
  }

  function check(element: HTMLElement | null): Promise<void> {
    const input = element!.querySelector<HTMLInputElement>("input")!;
    input.checked = !input.checked;
    input.dispatchEvent(new Event("change"));
    return nextTick();
  }

  const rowBox = (key: string) =>
    row(key).querySelector<HTMLElement>('[data-testid="secret-select"]');
  const headerBox = () =>
    document.querySelector<HTMLElement>('[data-testid="secrets-select-all"]');
  const selectionBar = () =>
    document.querySelector<HTMLElement>('[data-testid="secrets-selection"]');

  const keyName = (key: string) =>
    row(key).querySelector<HTMLElement>('[data-testid="secret-key"]')!;

  describe("long names", () => {
    const LONG_TWO = "ANOTHER_VERY_LONG_PAYMENT_PROVIDER_KEY";

    // Happy DOM lays nothing out, so say a name wider than 20 characters
    // overflows its cell.
    beforeEach(() => {
      Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
        configurable: true,
        get(this: HTMLElement) {
          return (this.textContent ?? "").length * 8;
        },
      });
      Object.defineProperty(HTMLElement.prototype, "clientWidth", {
        configurable: true,
        get: () => 160,
      });
    });
    afterEach(() => {
      Reflect.deleteProperty(HTMLElement.prototype, "scrollWidth");
      Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
    });

    async function show(names: string[]): Promise<void> {
      withSecrets(names);
      render();
      await nextTick();
      await nextTick();
    }

    it("cuts a long key with an ellipsis until it's clicked", async () => {
      await show([LONG_KEY]);
      const name = keyName(LONG_KEY);

      expect(name.tagName).toBe("BUTTON");
      expect(name.textContent?.trim()).toBe(LONG_KEY);
      expect(name.className).toContain("truncate");
      expect(name.getAttribute("aria-expanded")).toBe("false");
      expect(name.title).toBe("Click to show the full name");
    });

    it("leaves a name that fits as plain text a click does nothing to", async () => {
      state.revealedKey = "DATABASE_URL";
      state.revealedValue = "postgres://...";
      await show(keys);
      const name = keyName("REDIS_URL");

      expect(name.tagName).toBe("SPAN");
      expect(name.hasAttribute("aria-expanded")).toBe(false);
      expect(name.hasAttribute("title")).toBe(false);
      name.click();
      await nextTick();
      expect(events.hide).not.toHaveBeenCalled();
    });

    it("shows the full name on click, breaking after underscores, and folds it again", async () => {
      await show([LONG_KEY]);

      keyName(LONG_KEY).click();
      await nextTick();
      let name = keyName(LONG_KEY);
      expect(name.className).not.toContain("truncate");
      expect(name.getAttribute("aria-expanded")).toBe("true");
      expect(name.title).toBe("Click to shorten");
      expect(name.textContent).toBe(LONG_KEY);
      expect(name.querySelectorAll("wbr")).toHaveLength(
        LONG_KEY.split("_").length,
      );

      name.click();
      await nextTick();
      name = keyName(LONG_KEY);
      expect(name.className).toContain("truncate");
      expect(name.getAttribute("aria-expanded")).toBe("false");
    });

    it("opens one key name at a time", async () => {
      await show([LONG_KEY, LONG_TWO]);

      keyName(LONG_KEY).click();
      await nextTick();
      keyName(LONG_TWO).click();
      await nextTick();

      expect(keyName(LONG_KEY).getAttribute("aria-expanded")).toBe("false");
      expect(keyName(LONG_TWO).getAttribute("aria-expanded")).toBe("true");
    });

    it("hides a revealed value when a key name is opened", async () => {
      state.revealedKey = "DATABASE_URL";
      state.revealedValue = "postgres://...";
      await show(["DATABASE_URL", LONG_KEY]);

      keyName(LONG_KEY).click();
      await nextTick();

      expect(events.hide).toHaveBeenCalledTimes(1);
      expect(keyName(LONG_KEY).getAttribute("aria-expanded")).toBe("true");
    });

    it("folds an open key name when a value is revealed", async () => {
      await show(["DATABASE_URL", LONG_KEY]);
      keyName(LONG_KEY).click();
      await nextTick();

      // What the controller does once Reveal succeeds.
      state.revealedKey = "DATABASE_URL";
      state.revealedValue = "postgres://...";
      await nextTick();

      expect(keyName(LONG_KEY).getAttribute("aria-expanded")).toBe("false");
    });

    it("folds an open key name in another environment", async () => {
      await show([LONG_KEY]);
      keyName(LONG_KEY).click();
      await nextTick();

      state.environmentId = "env_2";
      await nextTick();
      await nextTick();
      expect(keyName(LONG_KEY).getAttribute("aria-expanded")).toBe("false");
    });

    it("forgets an open name once the filter hides it", async () => {
      await show([LONG_KEY, LONG_TWO]);
      keyName(LONG_KEY).click();
      await nextTick();

      state.filter = "ANOTHER";
      await nextTick();
      state.filter = "";
      await vi.waitFor(() =>
        expect(keyName(LONG_KEY).getAttribute("aria-expanded")).toBe("false"),
      );
    });
  });

  it("copies a key's name from its row and confirms it", async () => {
    withSecrets([LONG_KEY]);
    render();
    await nextTick();
    const copy = row(LONG_KEY).querySelector<HTMLButtonElement>(
      '[data-testid="secret-copy-key"]',
    )!;
    expect(copy.getAttribute("aria-label")).toBe(`Copy key ${LONG_KEY}`);

    copy.click();
    await vi.waitFor(() =>
      expect(copy.getAttribute("aria-label")).toBe(`Copied ${LONG_KEY}`),
    );
    expect(clipboard.copyText).toHaveBeenCalledWith(LONG_KEY);
    // Copying a name never reads the value.
    expect(events.copyValue).not.toHaveBeenCalled();
  });

  it("reports it when the browser blocks the copy", async () => {
    clipboard.copyText.mockResolvedValue(false);
    withSecrets(keys);
    render();
    await nextTick();
    row("REDIS_URL")
      .querySelector<HTMLButtonElement>('[data-testid="secret-copy-key"]')!
      .click();

    await vi.waitFor(() =>
      expect(events.copyError).toHaveBeenCalledWith(COPY_BLOCKED),
    );
  });

  it("shows the selection bar once a row is picked", async () => {
    withSecrets(keys);
    render();
    await nextTick();
    expect(selectionBar()).toBeNull();

    await check(rowBox("REDIS_URL"));
    expect(selectionBar()?.textContent).toContain("1 selected");
    expect(row("REDIS_URL").dataset.selected).toBe("true");

    await check(rowBox("STRIPE_KEY"));
    expect(selectionBar()?.textContent).toContain("2 selected");
  });

  it("copies the picked names one per line, in table order", async () => {
    withSecrets(keys);
    render();
    await nextTick();
    await check(rowBox("STRIPE_KEY"));
    await check(rowBox("DATABASE_URL"));

    button("Copy names")?.click();
    await vi.waitFor(() =>
      expect(selectionBar()?.textContent).toContain("Copied 2 key names"),
    );
    expect(clipboard.copyText).toHaveBeenCalledWith("DATABASE_URL\nSTRIPE_KEY");
  });

  it("selects only the filtered rows from the header box", async () => {
    withSecrets(keys);
    state.filter = "_URL";
    render();
    await nextTick();
    await check(headerBox());

    expect(selectionBar()?.textContent).toContain("2 selected");
    button("Copy names")?.click();
    await vi.waitFor(() =>
      expect(clipboard.copyText).toHaveBeenCalledWith(
        "DATABASE_URL\nREDIS_URL",
      ),
    );
  });

  it("marks the header box partly checked while only some rows are picked", async () => {
    withSecrets(keys);
    render();
    await nextTick();
    await check(rowBox("REDIS_URL"));

    const input = headerBox()!.querySelector<HTMLInputElement>("input")!;
    expect(input.indeterminate).toBe(true);
    expect(input.checked).toBe(false);
  });

  it("clears the selection from the bar", async () => {
    withSecrets(keys);
    render();
    await nextTick();
    await check(headerBox());
    button("Clear")?.click();
    await nextTick();

    expect(selectionBar()).toBeNull();
  });

  it("clears the selection in another environment", async () => {
    withSecrets(keys);
    render();
    await nextTick();
    await check(rowBox("REDIS_URL"));

    state.environmentId = "env_2";
    await nextTick();
    await nextTick();
    expect(selectionBar()).toBeNull();
  });

  it("lets someone who can only read copy names too", async () => {
    withSecrets(keys);
    render("read");
    await nextTick();
    await check(rowBox("REDIS_URL"));

    expect(button("Copy names")).toBeDefined();
  });

  it("spans the no-match row across the selection column", async () => {
    withSecrets(keys);
    state.filter = "NOPE";
    render();
    await nextTick();

    expect(
      document
        .querySelector('[data-testid="secrets-no-match"]')
        ?.getAttribute("colspan"),
    ).toBe("5");
  });

  function withKeys(names: string[]): void {
    state.secrets = names.map((key) => ({
      ...API_KEY,
      key,
    })) as never;
  }
  const tick = (key: string) => {
    const input = row(key).querySelector<HTMLInputElement>(
      '[data-testid="secret-select"] input',
    )!;
    input.checked = true;
    input.dispatchEvent(new Event("change"));
  };

  it("turns Copied back into Copy names after a moment", async () => {
    vi.useFakeTimers();
    try {
      withKeys(["DATABASE_URL", "REDIS_URL"]);
      render();
      await nextTick();
      tick("REDIS_URL");
      await nextTick();

      button("Copy names")?.click();
      await vi.advanceTimersByTimeAsync(0);
      expect(button("Copied 1 key name")).toBeDefined();

      await vi.advanceTimersByTimeAsync(1500);
      expect(button("Copy names")).toBeDefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("can't select all while the filter shows no rows", async () => {
    withKeys(["DATABASE_URL"]);
    state.filter = "NOPE";
    render();
    await nextTick();

    const all = document.querySelector<HTMLInputElement>(
      '[data-testid="secrets-select-all"] input',
    )!;
    expect(all.disabled).toBe(true);
  });
});

describe("SecretsTable on a narrow screen", () => {
  /** Shows TLS_CERT as a phone-sized screen lays it out. */
  async function onNarrowScreen(): Promise<void> {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query: string) =>
        ({
          matches: true,
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    );
    state.secrets = [TLS_CERT] as never;
    render();
    await nextTick();
  }

  const keyCell = () => row("TLS_CERT").querySelectorAll("td")[1]!;

  /** Reveals TLS_CERT on a narrow screen and returns its key cell. */
  async function revealedOnNarrowScreen(): Promise<HTMLElement> {
    await onNarrowScreen();
    state.revealedKey = "TLS_CERT";
    state.revealedValue = "-----BEGIN CERTIFICATE-----";
    state.revealedFile = TLS_CERT.file;
    await nextTick();
    return keyCell();
  }

  it("asks to reveal a file from its chip under the key", async () => {
    await onNarrowScreen();

    keyCell()
      .querySelector<HTMLButtonElement>('button[aria-label="Reveal TLS_CERT"]')!
      .click();

    expect(events.reveal).toHaveBeenCalledWith("TLS_CERT");
  });

  it("puts a revealed file under its key", async () => {
    const cell = await revealedOnNarrowScreen();

    expect(
      cell.querySelector('[data-testid="secret-revealed-value"] pre')
        ?.textContent,
    ).toBe("-----BEGIN CERTIFICATE-----");
  });

  it("downloads a revealed file from under its key", async () => {
    const revealed = await revealedOnNarrowScreen();

    revealed
      .querySelector<HTMLButtonElement>(
        '[data-testid="secret-revealed-download"]',
      )!
      .click();

    expect(events.downloadRevealed).toHaveBeenCalledTimes(1);
  });

  it("hides a revealed file from under its key", async () => {
    const revealed = await revealedOnNarrowScreen();

    revealed
      .querySelector<HTMLButtonElement>('button[aria-label="Hide TLS_CERT"]')!
      .click();

    expect(events.hide).toHaveBeenCalledTimes(1);
  });

  it("shows a spinner under a plain key while its value is on its way", async () => {
    await onNarrowScreen();
    state.secrets = [API_KEY] as never;
    state.revealingKey = "API_KEY";
    await nextTick();

    expect(
      row("API_KEY")
        .querySelectorAll("td")[1]!
        .querySelector('[data-testid="secret-revealing"]'),
    ).not.toBeNull();
  });

  it("puts nothing under a plain key on a narrow screen", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query: string) =>
        ({
          matches: true,
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    );
    state.secrets = [API_KEY] as never;
    render();
    await nextTick();
    expect(
      row("API_KEY").querySelector('button[aria-label="Reveal API_KEY"]'),
    ).toBeNull();
  });
});

describe("SecretsTable with secret references", () => {
  const DB_USER = { ...API_KEY, key: "DB_USER", version: 1 };

  /** References on: the panel hands down every text secret's key. */
  function referencesOn(): void {
    state.referenceKeys = new Set(["API_KEY", "DB_USER"]);
  }

  it("colours references in a revealed value, but not one to itself", async () => {
    referencesOn();
    state.secrets = [API_KEY, DB_USER] as never;
    render();
    await nextTick();
    state.revealedKey = "API_KEY";
    state.revealedValue = "user=${DB_USER} self=${API_KEY} ${HOME}";
    await nextTick();
    const value = row("API_KEY").querySelector(
      '[data-testid="secret-revealed-text"]',
    )!;
    expect(value.textContent).toBe("user=${DB_USER} self=${API_KEY} ${HOME}");
    expect(
      Array.from(value.querySelectorAll("[data-reference]")).map(
        (node) => node.textContent,
      ),
    ).toEqual(["${DB_USER}"]);
  });

  /** Reveals API_KEY with references on, stored with two of them. */
  async function revealWithReferences(): Promise<HTMLElement> {
    referencesOn();
    state.secrets = [API_KEY, DB_USER] as never;
    render();
    await nextTick();
    state.revealedKey = "API_KEY";
    state.revealedValue = "u=${DB_USER} p=${DB_PASS}";
    await nextTick();
    return row("API_KEY");
  }

  /** Reveals it filled in, where no secret is named `DB_PASS`. */
  async function revealFilledIn(
    value = "u=app p=${DB_PASS}",
    unfilled: FilledInValue["unfilled"] = [
      { reference: "${DB_PASS}", reason: "missing" },
    ],
  ): Promise<HTMLElement> {
    const cell = await revealWithReferences();
    state.showReferences = true;
    state.revealedResolved = { value, unfilled };
    await nextTick();
    return cell;
  }

  const revealedText = (cell: HTMLElement) =>
    cell.querySelector('[data-testid="secret-revealed-text"]')!;

  it("shows a revealed value as stored by default, with the switch off", async () => {
    const cell = await revealWithReferences();

    expect(
      cell.querySelector<HTMLInputElement>(
        '[data-testid="secret-show-references"] input[role="switch"]',
      )!.checked,
    ).toBe(false);
    expect(revealedText(cell).textContent).toBe("u=${DB_USER} p=${DB_PASS}");
  });

  it("asks to fill in references when the switch is turned on", async () => {
    const cell = await revealWithReferences();

    cell
      .querySelector<HTMLInputElement>(
        '[data-testid="secret-show-references"] input[role="switch"]',
      )!
      .click();

    expect(events.setShowReferences).toHaveBeenCalledWith(true);
  });

  it("shows the filled-in value while the switch is on", async () => {
    const cell = await revealFilledIn();

    expect(revealedText(cell).textContent).toBe("u=app p=${DB_PASS}");
  });

  it("marks the references nothing fills in", async () => {
    const cell = await revealFilledIn();

    expect(
      Array.from(revealedText(cell).querySelectorAll("[data-unfilled]")).map(
        (node) => node.textContent,
      ),
    ).toEqual(["${DB_PASS}"]);
  });

  it("names each reference nothing fills in", async () => {
    const cell = await revealFilledIn();

    expect(
      Array.from(
        cell.querySelectorAll('[data-testid="secret-unfilled-note"] span'),
      ).map((node) => node.textContent),
    ).toEqual(["${DB_PASS}"]);
  });

  it("says why a reference stays as written", async () => {
    const cell = await revealFilledIn("u=app p=${DB_HOST}", [
      { reference: "${DB_HOST}", reason: "loop", keys: ["API_KEY", "DB_HOST"] },
    ]);

    expect(
      cell.querySelector('[data-testid="secret-unfilled-note"]')?.textContent,
    ).toContain("API_KEY and DB_HOST refer to each other");
  });

  it("leaves reference text the server filled in unmarked", async () => {
    // A fallback put `${DB_USER}` there as text; the server lists nothing.
    const cell = await revealFilledIn("u=${DB_USER}", []);

    expect(revealedText(cell).querySelectorAll("[data-unfilled]")).toHaveLength(
      0,
    );
    expect(
      cell.querySelector('[data-testid="secret-unfilled-note"]'),
    ).toBeNull();
  });

  it("copies the filled-in value", async () => {
    const cell = await revealFilledIn();

    cell
      .querySelector<HTMLButtonElement>('[data-testid="secret-revealed-copy"]')!
      .click();
    await nextTick();

    expect(clipboard.copyText).toHaveBeenCalledWith("u=app p=${DB_PASS}");
  });

  it("locks the switch while the filled-in value is on its way", async () => {
    const cell = await revealWithReferences();

    state.resolvingReferences = true;
    await nextTick();

    expect(
      cell.querySelector<HTMLInputElement>(
        '[data-testid="secret-show-references"] input[role="switch"]',
      )!.disabled,
    ).toBe(true);
    expect(
      cell.querySelector(
        '[data-testid="secret-show-references"] [data-testid="switch-loading"]',
      ),
    ).not.toBeNull();
  });

  it.each([
    ["a value without references", true, "plain"],
    ["references turned off", false, "u=${DB_USER}"],
  ])("has no switch for %s", async (_case, on, value) => {
    if (on) referencesOn();
    state.secrets = [API_KEY, DB_USER] as never;
    render();
    await nextTick();
    state.revealedKey = "API_KEY";
    state.revealedValue = value;
    await nextTick();

    expect(
      document.querySelector('[data-testid="secret-show-references"]'),
    ).toBeNull();
  });
});
