import { createApp, h } from "vue";
import { afterEach, describe, expect, it } from "vitest";
import DbSpinner from "./DbSpinner.vue";

let app: ReturnType<typeof createApp> | null = null;

function mountSpinner(props: { class?: string } = {}): SVGElement {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(DbSpinner, props) });
  app.mount(host);
  return host.querySelector("svg")!;
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("DbSpinner", () => {
  it("takes its size from the caller's class alone", () => {
    const spinner = mountSpinner({ class: "h-3 w-3" });

    expect(spinner.classList.contains("h-5")).toBe(false);
  });

  it("is 20px when the caller sets no size", () => {
    const spinner = mountSpinner();

    expect(spinner.classList.contains("h-5")).toBe(true);
  });
});
