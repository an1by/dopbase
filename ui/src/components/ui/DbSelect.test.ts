import { createApp, h } from "vue";
import { afterEach, describe, expect, it } from "vitest";
import DbSelect from "./DbSelect.vue";

let app: ReturnType<typeof createApp> | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("DbSelect", () => {
  it("draws a taller control when it has no label", () => {
    const host = document.createElement("div");
    document.body.append(host);
    app = createApp(() =>
      h(DbSelect, {
        modelValue: "dev",
        options: [{ label: "dev", value: "dev" }],
      }),
    );
    app.mount(host);
    expect(host.querySelector("label")).toBeNull();
    expect(host.querySelector("select")!.parentElement!.className).toContain(
      "h-10",
    );
  });
});
