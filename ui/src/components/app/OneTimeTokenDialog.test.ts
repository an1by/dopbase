/* eslint-disable vue/one-component-per-file */
import { createApp, h, nextTick, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import OneTimeTokenDialog from "./OneTimeTokenDialog.vue";

let app: ReturnType<typeof createApp> | null = null;

function mountDialog(onAcknowledge = vi.fn()) {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({
    render: () =>
      h(OneTimeTokenDialog, {
        open: true,
        title: "Runner token created",
        token: "dbs_secret",
        name: "production",
        id: "tok_123",
        detail: "This token expires in 30 days.",
        onAcknowledge,
      }),
  });
  app.mount(host);
  return { onAcknowledge };
}

// Tests replace the clipboard and execCommand on the shared globals, and
// vi.restoreAllMocks doesn't undo defineProperty.
const clipboardDescriptor = Object.getOwnPropertyDescriptor(
  navigator,
  "clipboard",
);
const execCommandDescriptor = Object.getOwnPropertyDescriptor(
  document,
  "execCommand",
);

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  for (const [target, name, descriptor] of [
    [navigator, "clipboard", clipboardDescriptor],
    [document, "execCommand", execCommandDescriptor],
  ] as const) {
    if (descriptor) Object.defineProperty(target, name, descriptor);
    else Reflect.deleteProperty(target, name);
  }
});

describe("OneTimeTokenDialog", () => {
  it("shows the token in its field", () => {
    mountDialog();

    const input = document.querySelector<HTMLInputElement>(
      '[data-testid="one-time-token"]',
    );
    expect(input?.value).toBe("dbs_secret");
  });

  it("adds the page's detail to the warning", () => {
    mountDialog();

    expect(document.querySelector('[role="note"]')?.textContent).toContain(
      "This token expires in 30 days.",
    );
  });

  it("shows the token id when there's no scope", () => {
    mountDialog();

    const summary = Array.from(document.querySelectorAll("dd")).map((value) =>
      value.textContent?.trim(),
    );
    expect(summary).toEqual(["production", "tok_123"]);
  });

  it("reports once that the token was stored", () => {
    const { onAcknowledge } = mountDialog();

    document
      .querySelector<HTMLButtonElement>('[role="dialog"] footer button')!
      .click();
    expect(onAcknowledge).toHaveBeenCalledOnce();
  });

  it("selects the token and shows manual copy guidance on failure", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: undefined,
      configurable: true,
    });
    Object.defineProperty(document, "execCommand", {
      value: vi.fn(() => false),
      configurable: true,
    });
    mountDialog();

    const copy = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Copy"]',
    );
    expect(copy).not.toBeNull();
    copy?.click();
    await nextTick();
    await nextTick();

    const input = document.querySelector<HTMLInputElement>(
      '[data-testid="one-time-token"]',
    );
    expect(document.activeElement).toBe(input);
    expect(input?.selectionStart).toBe(0);
    expect(input?.selectionEnd).toBe("dbs_secret".length);
    expect(document.body.textContent).toContain("Press Ctrl+C or Command+C");
  });

  it("shows the scope in place of the token id when it has one", () => {
    mountWithScope();

    const summary = Array.from(document.querySelectorAll("dt")).map((term) => [
      term.textContent?.trim(),
      term.nextElementSibling?.textContent?.trim(),
    ]);
    expect(summary).toContainEqual(["Scope", "payments"]);
    expect(document.querySelector("dl")?.textContent).not.toContain("tok_1");
  });

  it("clears the copy error once a later copy works", async () => {
    const writeText = failingClipboard();
    mountWithScope();

    await clickCopy();
    expect(copyAlert()).not.toBeNull();

    writeText.mockResolvedValue(undefined);
    await clickCopy();
    expect(copyAlert()).toBeNull();
  });

  it("clears the copy error when it opens again", async () => {
    failingClipboard();
    const { open } = mountWithScope();

    await clickCopy();
    expect(copyAlert()).not.toBeNull();

    open.value = false;
    await nextTick();
    open.value = true;
    await nextTick();
    expect(copyAlert()).toBeNull();
  });
});

/** A Clipboard API that refuses, with no fallback, so every copy fails. */
function failingClipboard() {
  const writeText = vi.fn().mockRejectedValue(new Error("denied"));
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
  Object.defineProperty(document, "execCommand", {
    value: vi.fn(() => false),
    configurable: true,
  });
  return writeText;
}

function mountWithScope() {
  const open = ref(true);
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({
    render: () =>
      h(OneTimeTokenDialog, {
        open: open.value,
        title: "Agent token created",
        token: "dbs_secret",
        name: "ci",
        id: "tok_1",
        scope: "payments",
        expires: "in 30 days",
        usage: "dop run -- make",
      }),
  });
  app.mount(host);
  return { open };
}

async function clickCopy(): Promise<void> {
  document
    .querySelector<HTMLButtonElement>('button[aria-label="Copy"]')!
    .click();
  await new Promise((resolve) => setTimeout(resolve));
  await nextTick();
}

const copyAlert = () => document.querySelector('[role="alert"]');
