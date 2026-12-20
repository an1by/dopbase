import { createApp, h, nextTick } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import DbSheet from "./DbSheet.vue";

let app: ReturnType<typeof createApp> | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  document.body.style.overflow = "";
});

describe("DbSheet", () => {
  it("closes on Escape but not on other keys", async () => {
    const onClose = vi.fn();
    const host = document.createElement("div");
    document.body.append(host);
    app = createApp(() =>
      h(DbSheet, { open: true, title: "Event", side: "right", onClose }),
    );
    app.mount(host);
    await nextTick();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(onClose).not.toHaveBeenCalled();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
