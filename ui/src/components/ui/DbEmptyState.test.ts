import { createApp, h } from "vue";
import { afterEach, describe, expect, it } from "vitest";
import DbEmptyState from "./DbEmptyState.vue";

let app: ReturnType<typeof createApp> | null = null;

function mountEmpty(
  props: Record<string, unknown>,
  slots: Record<string, () => ReturnType<typeof h>> = {},
): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp(() =>
    h(DbEmptyState, { title: "No projects", ...props }, slots),
  );
  app.mount(host);
  return host;
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("DbEmptyState", () => {
  it("shows an illustration from the art slot", () => {
    const host = mountEmpty(
      {},
      { art: () => h("svg", { "data-testid": "art" }) },
    );
    expect(host.querySelector('[data-testid="art"]')).not.toBeNull();
  });

  it("shows a description slot with a link in the text line", () => {
    const host = mountEmpty(
      {},
      { description: () => h("a", { href: "/docs" }, "Read the docs") },
    );
    expect(host.querySelector("p a")).not.toBeNull();
  });

  it("shows the actions slot", () => {
    const host = mountEmpty({}, { actions: () => h("button", "New project") });
    expect(host.querySelector("button")).not.toBeNull();
  });

  it("shows just the title without an icon, text or actions", () => {
    const host = mountEmpty({});
    expect(host.textContent?.trim()).toBe("No projects");
    expect(host.querySelector("p")).toBeNull();
  });
});
