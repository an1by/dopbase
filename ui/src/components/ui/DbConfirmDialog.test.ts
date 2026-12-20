import { createApp, h, nextTick } from "vue";
import { afterEach, describe, expect, it } from "vitest";
import DbConfirmDialog from "./DbConfirmDialog.vue";

let app: ReturnType<typeof createApp> | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  document.body.style.overflow = "";
});

describe("DbConfirmDialog", () => {
  it("asks plainly, with no description or word to type", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    app = createApp(() =>
      h(DbConfirmDialog, {
        open: true,
        title: "Turn it off?",
        tone: "primary",
      }),
    );
    app.mount(host);
    await nextTick();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector("p.text-sm")).toBeNull();
    expect(dialog.querySelector("input")).toBeNull();
  });
});
