import { createApp, h, nextTick } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import EnvDropZone from "./EnvDropZone.vue";
import { installQueryLayer } from "~/tests/pinia";

let app: ReturnType<typeof createApp> | null = null;
const onDropFile = vi.fn();

function mountZone(importing: boolean): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp(() =>
    h(EnvDropZone, { importing, primary: true, onDropFile }),
  );
  installQueryLayer(app);
  app.mount(host);
  return host.querySelector<HTMLElement>('[data-testid="env-drop-zone"]')!;
}

function drag(target: HTMLElement, type: string, files: File[] = []): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { files } });
  target.dispatchEvent(event);
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("EnvDropZone", () => {
  it("highlights while a file is dragged over it", async () => {
    const zone = mountZone(false);

    drag(zone, "dragover");
    await nextTick();

    expect(zone.dataset.dragging).toBe("true");
  });

  it("drops the highlight when the drag leaves", async () => {
    const zone = mountZone(false);
    drag(zone, "dragover");
    await nextTick();

    drag(zone, "dragleave");
    await nextTick();

    expect(zone.hasAttribute("data-dragging")).toBe(false);
  });

  it("ignores a drop with no file", async () => {
    const zone = mountZone(false);

    drag(zone, "drop");
    await nextTick();

    expect(onDropFile).not.toHaveBeenCalled();
  });

  it("drops the highlight once something is dropped", async () => {
    const zone = mountZone(false);
    drag(zone, "dragover");

    drag(zone, "drop");
    await nextTick();

    expect(zone.hasAttribute("data-dragging")).toBe(false);
  });

  it("says it is reading while a file imports", () => {
    const zone = mountZone(true);
    expect(zone.textContent).toContain("Reading the file…");
  });
});
