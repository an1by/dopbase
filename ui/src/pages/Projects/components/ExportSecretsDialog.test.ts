import { createApp, h, nextTick, ref, type Ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ExportSecretsDialog from "./ExportSecretsDialog.vue";

let app: ReturnType<typeof createApp> | null = null;
const { createObjectURL, revokeObjectURL } = URL;

beforeEach(() => {
  // The dialog hands the file to the browser through an object URL.
  URL.createObjectURL = vi.fn(() => "blob:export");
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.replaceChildren();
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
  vi.restoreAllMocks();
});

type Action = (
  signal: AbortSignal,
  options: { resolve: boolean },
) => Promise<string>;

function mountWith(
  open: Ref<boolean>,
  action: Action,
  extra: {
    references?: boolean;
    onClose?: () => void;
    onExported?: () => void;
  } = {},
): void {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({
    render: () =>
      h(ExportSecretsDialog, {
        open: open.value,
        environmentName: "prod",
        projectName: "payments",
        action,
        ...extra,
      }),
  });
  app.mount(host);
}

function mount(references: boolean) {
  const action = vi.fn(async () => "KEY=value\n");
  mountWith(ref(true), action, { references });
  return action;
}

function alertText(): string | null {
  return document.querySelector('[role="alert"]')?.textContent?.trim() ?? null;
}

async function download(): Promise<void> {
  Array.from(document.querySelectorAll("button"))
    .find((button) => button.textContent?.trim() === "Download .env")!
    .click();
  await nextTick();
  await nextTick();
}

describe("ExportSecretsDialog and secret references", () => {
  it("asks for final values unless Keep references is ticked", async () => {
    const action = mount(true);
    await nextTick();
    expect(document.body.textContent).toContain("Keep references");
    await download();
    expect(action).toHaveBeenLastCalledWith(expect.any(AbortSignal), {
      resolve: true,
    });

    document
      .querySelector<HTMLInputElement>(
        '[data-testid="export-keep-references"] input, input[data-testid="export-keep-references"]',
      )!
      .click();
    await nextTick();
    await download();
    expect(action).toHaveBeenLastCalledWith(expect.any(AbortSignal), {
      resolve: false,
    });
  });

  it("has no choice while references are off", async () => {
    const action = mount(false);
    await nextTick();
    expect(document.body.textContent).not.toContain("Keep references");
    await download();
    expect(action).toHaveBeenLastCalledWith(expect.any(AbortSignal), {
      resolve: false,
    });
  });

  it("shows why the export failed", async () => {
    const action = vi.fn(async () => {
      throw new Error("boom");
    });
    mountWith(ref(true), action);
    await nextTick();
    await download();
    await vi.waitFor(() => expect(alertText()).toBe("boom"));
  });

  it("clears a failed export when the dialog opens again", async () => {
    const open = ref(true);
    const action = vi.fn(async () => {
      throw new Error("boom");
    });
    mountWith(open, action);
    await nextTick();
    await download();
    await vi.waitFor(() => expect(alertText()).toBe("boom"));

    open.value = false;
    await nextTick();
    open.value = true;
    await nextTick();
    await nextTick();
    expect(alertText()).toBeNull();
  });

  it("downloads the file named after the project and environment, then closes", async () => {
    const onClose = vi.fn();
    const onExported = vi.fn();
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    mountWith(
      ref(true),
      vi.fn(async () => "A=1\n"),
      { onClose, onExported },
    );
    await nextTick();
    await download();
    await vi.waitFor(() => expect(onExported).toHaveBeenCalledOnce());
    expect(names).toEqual(["payments_prod.env"]);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("closes from Cancel", async () => {
    const onClose = vi.fn();
    mountWith(
      ref(true),
      vi.fn(async () => ""),
      { onClose },
    );
    await nextTick();
    Array.from(document.querySelectorAll("button"))
      .find((button) => button.textContent?.trim() === "Cancel")!
      .click();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("closes on Escape", async () => {
    const onClose = vi.fn();
    mountWith(
      ref(true),
      vi.fn(async () => ""),
      { onClose },
    );
    await nextTick();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("drops the result of an export closed midway", async () => {
    const open = ref(true);
    const onExported = vi.fn();
    let finish!: (value: string) => void;
    const action = vi.fn(
      () => new Promise<string>((resolve) => (finish = resolve)),
    );
    mountWith(open, action, { onExported });
    await nextTick();
    await download();
    open.value = false;
    await nextTick();
    finish("A=1\n");
    await nextTick();
    await nextTick();
    expect(onExported).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
});
