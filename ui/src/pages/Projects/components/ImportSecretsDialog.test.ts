import { createApp, h, nextTick, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installQueryLayer } from "~/tests/pinia";

const push = vi.fn();
vi.mock("vue-router", () => ({
  useRoute: () => ({ params: { projectRef: "payments" } }),
  useRouter: () => ({ push }),
}));

import ImportSecretsDialog from "./ImportSecretsDialog.vue";

let app: ReturnType<typeof createApp> | null = null;
const onClose = vi.fn();
const open = ref(true);

function mountDialog(): void {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp(() =>
    h(ImportSecretsDialog, {
      open: open.value,
      environmentId: "env_1",
      environmentName: "prod",
      onClose,
    }),
  );
  installQueryLayer(app);
  app.mount(host);
}

function pick(file: File | null): void {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", {
    configurable: true,
    value: file ? [file] : [],
  });
  input.dispatchEvent(new Event("change"));
}

afterEach(() => {
  app?.unmount();
  app = null;
  open.value = true;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

function alert(): HTMLElement | null {
  return document.querySelector('[role="alert"]');
}

describe("ImportSecretsDialog", () => {
  it("ignores an empty pick", async () => {
    mountDialog();
    pick(null);
    await nextTick();
    await nextTick();
    expect(alert()).toBeNull();
    expect(push).not.toHaveBeenCalled();
  });

  it("closes once a parsed file opens the review page", async () => {
    push.mockResolvedValue(undefined);
    mountDialog();
    pick(new File(["A=1\nnot a line\n"], "prod.env"));
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it("stays open when the file is refused", async () => {
    mountDialog();
    pick(new File(["just words"], "cert.pem"));
    await vi.waitFor(() => expect(alert()).not.toBeNull());
    expect(onClose).not.toHaveBeenCalled();
  });

  it("clears a refused file when the dialog opens again", async () => {
    mountDialog();
    pick(new File(["just words"], "cert.pem"));
    await vi.waitFor(() => expect(alert()).not.toBeNull());

    open.value = false;
    await nextTick();
    open.value = true;
    await nextTick();
    await nextTick();
    expect(alert()).toBeNull();
  });

  it("says when the file can't be read", async () => {
    mountDialog();
    const broken = new File(["A=1"], "a.env");
    broken.arrayBuffer = () => Promise.reject(new Error("io"));
    pick(broken);
    await vi.waitFor(() =>
      expect(alert()?.textContent?.trim()).toBe("The file could not be read."),
    );
  });

  it("closes from Cancel", async () => {
    mountDialog();
    await nextTick();
    Array.from(document.querySelectorAll("button"))
      .find((button) => button.textContent?.trim() === "Cancel")!
      .click();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("closes on Escape", async () => {
    mountDialog();
    await nextTick();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
