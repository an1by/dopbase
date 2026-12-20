import { createApp, h, nextTick } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompareCellView, FillDialog } from "./ComparePanel.controller";
import FillSecretDialog from "./FillSecretDialog.vue";

function cell(
  id: string,
  name: string,
  version: number | null,
): CompareCellView {
  return {
    column: {
      id,
      name,
      protected: false,
      level: "manage",
      valuesCompared: true,
    },
    status: version === null ? "missing" : "same",
    version,
    fillable: version === null,
  } as CompareCellView;
}

let app: ReturnType<typeof createApp> | null = null;
const handlers = {
  "onUpdate:choice": vi.fn(),
  "onUpdate:value": vi.fn(),
  "onUpdate:file": vi.fn(),
  onConfirm: vi.fn(),
  onClose: vi.fn(),
};

function mountDialog(choice: string, error: string | null = null): void {
  const dialog: FillDialog = {
    key: "API_KEY",
    target: cell("env_prod", "prod", null),
    sources: [cell("env_staging", "staging", 3)],
    choice,
    value: "typed",
    file: null,
  };
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp(() =>
    h(FillSecretDialog, { dialog, filling: false, error, ...handlers }),
  );
  app.mount(host);
}

function radio(value: string): HTMLInputElement {
  return document.querySelector<HTMLInputElement>(
    `input[name="fill-choice"][value="${value}"]`,
  )!;
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("FillSecretDialog", () => {
  it("names the version the save creates", async () => {
    mountDialog("own");
    await nextTick();
    expect(document.body.textContent).toContain("Saved as v1 in prod");
  });

  it("shows the error it is given", async () => {
    mountDialog("own", "Could not save.");
    await nextTick();
    expect(document.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
      "Could not save.",
    );
  });

  it.each(["env_staging", "own", "file"])(
    "reports the %s choice",
    async (value) => {
      mountDialog(value === "own" ? "file" : "own");
      await nextTick();
      radio(value).dispatchEvent(new Event("change"));
      expect(handlers["onUpdate:choice"].mock.calls).toEqual([[value]]);
    },
  );

  it("reports a typed value", async () => {
    mountDialog("own");
    await nextTick();
    const textarea = document.querySelector("textarea")!;
    textarea.value = "new";
    textarea.dispatchEvent(new Event("input"));
    expect(handlers["onUpdate:value"]).toHaveBeenCalledWith("new");
  });

  it("saves on submit", async () => {
    mountDialog("own");
    await nextTick();
    document
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { cancelable: true }));
    expect(handlers.onConfirm).toHaveBeenCalledOnce();
  });

  it("reports the dropped file", async () => {
    mountDialog("file");
    await nextTick();
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", {
      value: { files: [new File(["pem"], "server.pem")] },
    });

    document
      .querySelector('[data-testid="secret-file-drop"]')!
      .dispatchEvent(drop);

    await vi.waitFor(() =>
      expect(handlers["onUpdate:file"]).toHaveBeenCalledWith(
        expect.objectContaining({ name: "server.pem" }),
      ),
    );
  });

  it("closes from Cancel", async () => {
    mountDialog("own");
    await nextTick();

    Array.from(document.querySelectorAll("button"))
      .find((button) => button.textContent?.trim() === "Cancel")!
      .click();

    expect(handlers.onClose).toHaveBeenCalledOnce();
  });

  it("closes on Escape", async () => {
    mountDialog("own");
    await nextTick();

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

    expect(handlers.onClose).toHaveBeenCalledOnce();
  });
});
