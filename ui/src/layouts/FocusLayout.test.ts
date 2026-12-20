import { createApp, h } from "vue";
import { afterEach, describe, expect, it } from "vitest";
import FocusLayout from "./FocusLayout.vue";

let app: ReturnType<typeof createApp> | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("FocusLayout", () => {
  it("names the server and renders the page", () => {
    const host = document.createElement("div");
    document.body.append(host);
    app = createApp({
      render: () => h(FocusLayout, null, { default: () => h("p", "Approve") }),
    });
    app.mount(host);
    expect(
      host.querySelector('[data-testid="focus-endpoint"]')?.textContent?.trim(),
    ).toBe(window.location.origin);
    expect(host.textContent).toContain("Approve");
  });
});
