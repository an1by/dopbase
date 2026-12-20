import { createApp, h } from "vue";
import { afterEach, describe, expect, it } from "vitest";
import DbLevelBadge from "./DbLevelBadge.vue";

let app: ReturnType<typeof createApp> | null = null;

function mount(render: () => ReturnType<typeof h>): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render });
  app.mount(host);
  return host;
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("DbLevelBadge", () => {
  it("lights the given number of bars", () => {
    const host = mount(() =>
      h(DbLevelBadge, { label: "Write", filled: 3, strong: false }),
    );
    const bars = Array.from(host.querySelectorAll('[data-testid="level-bar"]'));

    expect(host.textContent?.trim()).toBe("Write");
    expect(bars).toHaveLength(5);
    expect(
      bars.filter((bar) => bar.className.includes("bg-ink-strong")),
    ).toHaveLength(3);
  });

  it("uses the accent colour for strong levels", () => {
    const host = mount(() =>
      h(DbLevelBadge, { label: "Manage", filled: 4, strong: true }),
    );
    const bars = Array.from(host.querySelectorAll('[data-testid="level-bar"]'));

    expect(
      bars.filter((bar) => bar.className.includes("bg-accent")),
    ).toHaveLength(4);
  });
});
