import { createApp, h } from "vue";
import { afterEach, describe, expect, it } from "vitest";
import DbAvatar from "./DbAvatar.vue";

let app: ReturnType<typeof createApp> | null = null;

function mount(props: Record<string, unknown>): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(DbAvatar, { name: "", ...props }) });
  app.mount(host);
  return host;
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("DbAvatar", () => {
  it("shows the first letter of an email in capitals", () => {
    const host = mount({ name: "maya@dopbase.com" });
    expect(host.textContent?.trim()).toBe("M");
    expect(host.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  });

  it("falls back to a question mark for an empty name", () => {
    const host = mount({ name: "   " });
    expect(host.textContent?.trim()).toBe("?");
  });

  it("dims a disabled account", () => {
    const host = mount({ name: "sam@dopbase.com", muted: true });
    expect(host.firstElementChild?.className).toContain("opacity-50");
  });

  it("draws the smaller tile at the sm size", () => {
    const host = mount({ name: "sam@dopbase.com", size: "sm" });
    expect(host.firstElementChild?.className).toContain("h-6");
  });
});
