import { createApp, h, nextTick } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ONE_FILE_MESSAGE, type SecretFileDraft } from "~/utils/file-secret";
import SecretFileDrop from "./SecretFileDrop.vue";

let app: ReturnType<typeof createApp> | null = null;
const onUpdateFile = vi.fn();

function mountDrop(file: SecretFileDraft | null): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp(() =>
    h(SecretFileDrop, { file, "onUpdate:file": onUpdateFile }),
  );
  app.mount(host);
  return host.querySelector<HTMLElement>('[data-testid="secret-file-drop"]')!;
}

function drop(target: HTMLElement, files: File[]): void {
  const event = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { files } });
  target.dispatchEvent(event);
}

const binary: SecretFileDraft = {
  name: "key.p12",
  size: 3,
  encoding: "base64",
  value: "AAEC",
};

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("SecretFileDrop", () => {
  function fileError(): string | null {
    return (
      document
        .querySelector('[data-testid="secret-file-error"]')
        ?.textContent?.trim() ?? null
    );
  }

  it("highlights the box while a file is dragged over it", async () => {
    const box = mountDrop(null);

    box.dispatchEvent(new Event("dragover", { cancelable: true }));
    await nextTick();
    expect(box.className).toContain("border-accent");

    box.dispatchEvent(new Event("dragleave", { cancelable: true }));
    await nextTick();
    expect(box.className).not.toContain("border-accent");
  });

  it("changes nothing on a drop with no files", async () => {
    const box = mountDrop(null);

    drop(box, []);
    await new Promise((resolve) => setTimeout(resolve));
    await nextTick();

    expect(fileError()).toBeNull();
    expect(onUpdateFile).not.toHaveBeenCalled();
  });

  it("refuses two files at once", async () => {
    const box = mountDrop(null);

    drop(box, [new File(["a"], "a.txt"), new File(["b"], "b.txt")]);
    await nextTick();

    expect(fileError()).toBe(ONE_FILE_MESSAGE);
    expect(onUpdateFile).not.toHaveBeenCalled();
  });

  it("reads a dropped text file", async () => {
    const box = mountDrop(null);

    drop(box, [new File(["hello"], "hello.txt")]);

    await vi.waitFor(() =>
      expect(onUpdateFile).toHaveBeenCalledWith(
        expect.objectContaining({ name: "hello.txt", encoding: "text" }),
      ),
    );
  });

  it("says a dropped file is empty", async () => {
    const box = mountDrop(null);

    drop(box, [new File([], "empty.txt")]);

    await vi.waitFor(() => expect(fileError()).toBe("empty.txt is empty."));
  });

  it("says when a dropped file can't be read", async () => {
    const box = mountDrop(null);
    const broken = new File(["x"], "x.txt");
    broken.arrayBuffer = () => Promise.reject(new Error("io"));

    drop(box, [broken]);

    await vi.waitFor(() =>
      expect(fileError()).toBe("The file could not be read."),
    );
  });

  it("describes a binary file", () => {
    mountDrop(binary);
    expect(
      document.querySelector('[data-testid="secret-file-note"]')?.textContent,
    ).toMatch(/Binary file/);
  });

  it("opens the picker from Choose another file", () => {
    mountDrop(binary);
    const input = document.querySelector<HTMLInputElement>(
      '[data-testid="secret-file-input"]',
    )!;
    const click = vi.spyOn(input, "click");
    document
      .querySelector<HTMLButtonElement>('[data-testid="secret-file-upload"]')!
      .click();
    expect(click).toHaveBeenCalledOnce();
  });

  it("removes the chosen file", () => {
    mountDrop(binary);
    Array.from(document.querySelectorAll("button"))
      .find((button) => button.textContent?.trim() === "Remove")!
      .click();
    expect(onUpdateFile).toHaveBeenCalledWith(null);
  });

  it("opens the picker from Choose file when empty", () => {
    mountDrop(null);
    const input = document.querySelector<HTMLInputElement>(
      '[data-testid="secret-file-input"]',
    )!;
    const click = vi.spyOn(input, "click");
    document
      .querySelector<HTMLButtonElement>('[data-testid="secret-file-upload"]')!
      .click();
    expect(click).toHaveBeenCalled();
  });
});
