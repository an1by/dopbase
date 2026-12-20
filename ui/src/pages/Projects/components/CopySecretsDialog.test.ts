import { createApp, h, nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as secretsApi from "~/services/secrets.api";
import type { CopySource } from "./EmptyEnvironment.controller";
import { installQueryLayer } from "~/tests/pinia";

vi.mock("~/services/secrets.api", async (original) => ({
  ...(await original<typeof secretsApi>()),
  listSecrets: vi.fn(),
  copySecrets: vi.fn(),
}));

import CopySecretsDialog from "./CopySecretsDialog.vue";

const dev: CopySource = {
  id: "env_dev",
  name: "dev",
  secretCount: 2,
  canCopyValues: true,
};

function secret(key: string, version = 1) {
  return { key, version, createdAt: "", updatedAt: "" };
}

let app: ReturnType<typeof createApp> | null = null;
const onClose = vi.fn();
const onCopied = vi.fn();

function mountDialog(source: CopySource = dev): void {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp(() =>
    h(CopySecretsDialog, {
      open: true,
      environmentId: "env_staging",
      environmentName: "staging",
      source,
      withValues: false,
      onClose,
      onCopied,
    }),
  );
  installQueryLayer(app);
  app.mount(host);
}

function button(text: string): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === text,
  );
}

function checkbox(label: string): HTMLInputElement {
  return Array.from(document.querySelectorAll("label"))
    .find((candidate) => candidate.textContent?.trim() === label)!
    .querySelector("input")!;
}

async function loaded(): Promise<void> {
  await vi.waitFor(() =>
    expect(
      document.querySelector('[aria-label="Keys to copy"]'),
    ).not.toBeNull(),
  );
}

beforeEach(() => {
  vi.mocked(secretsApi.listSecrets).mockResolvedValue([
    secret("LOG_LEVEL"),
    secret("API_KEY", 4),
  ]);
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("CopySecretsDialog", () => {
  it("shows a skeleton until the keys load", async () => {
    mountDialog();
    expect(
      document.querySelector('[data-testid="copy-secrets-loading"]'),
    ).not.toBeNull();

    await loaded();

    expect(
      document.querySelector('[data-testid="copy-secrets-loading"]'),
    ).toBeNull();
  });

  it("counts a key out once it is unticked", async () => {
    mountDialog();
    await loaded();

    checkbox("LOG_LEVEL").click();
    await nextTick();

    expect(document.body.textContent).toContain("1 of 2 keys");
  });

  it("ticks every key again from the header box", async () => {
    mountDialog();
    await loaded();
    checkbox("LOG_LEVEL").click();
    await nextTick();

    checkbox("1 of 2 keys").click();
    await nextTick();

    expect(document.body.textContent).toContain("2 of 2 keys");
  });

  it("says where the values go once Keys and values is picked", async () => {
    mountDialog();
    await loaded();
    expect(document.body.textContent).not.toMatch(/on the server/);

    button("Keys and values")!.click();
    await nextTick();

    expect(document.body.textContent).toMatch(/on the server/);
  });

  it("copies the ticked keys with their values and reports the result", async () => {
    const response = { copiedKeys: ["API_KEY"], skippedKeys: [] };
    vi.mocked(secretsApi.copySecrets).mockResolvedValue(response);
    mountDialog();
    await loaded();
    checkbox("LOG_LEVEL").click();
    button("Keys and values")!.click();
    await nextTick();

    button("Copy 1 key")!.click();
    await vi.waitFor(() => expect(onCopied).toHaveBeenCalledWith(response));

    expect(secretsApi.copySecrets).toHaveBeenCalledWith(
      "env_staging",
      "env_dev",
      ["API_KEY"],
      true,
    );
  });

  it("says why the keys could not load", async () => {
    vi.mocked(secretsApi.listSecrets).mockRejectedValue(new Error("offline"));
    mountDialog();

    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(
        "Could not load the keys in dev",
      ),
    );
  });

  it("offers no values from a source you can't read", async () => {
    mountDialog({ ...dev, canCopyValues: false });
    await loaded();

    expect(button("Keys and values")).toBeUndefined();
  });

  it("loads the keys again on Try again", async () => {
    vi.mocked(secretsApi.listSecrets).mockRejectedValueOnce(
      new Error("offline"),
    );
    mountDialog();
    await vi.waitFor(() => expect(button("Try again")).toBeDefined());
    vi.mocked(secretsApi.listSecrets).mockResolvedValue([secret("ONLY")]);

    button("Try again")!.click();

    await vi.waitFor(() =>
      expect(document.body.textContent).toContain("1 of 1 key"),
    );
  });

  it.each([
    ["Cancel", () => button("Cancel")!.click()],
    [
      "Escape",
      () =>
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })),
    ],
  ])("closes on %s", async (_, close) => {
    mountDialog();
    await loaded();

    close();

    expect(onClose).toHaveBeenCalledOnce();
  });

  it("stays open with a message when the copy fails", async () => {
    vi.mocked(secretsApi.copySecrets).mockRejectedValue(new Error("down"));
    mountDialog();
    await vi.waitFor(() => expect(button("Copy 2 keys")).toBeDefined());
    button("Copy 2 keys")!.click();
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(
        "The keys could not be copied. Try again.",
      ),
    );
    expect(onCopied).not.toHaveBeenCalled();
  });
});
