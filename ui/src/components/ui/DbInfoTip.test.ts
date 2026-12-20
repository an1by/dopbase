import { createApp, h, nextTick } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import DbInfoTip from "./DbInfoTip.vue";

let app: ReturnType<typeof createApp> | null = null;

function mount(): HTMLButtonElement {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp(() =>
    h(DbInfoTip, {
      text: "Live tokens held by AI agents.",
      label: "About AI agent tokens",
    }),
  );
  app.mount(host);
  return host.querySelector<HTMLButtonElement>(
    'button[aria-label="About AI agent tokens"]',
  )!;
}

const tip = () => document.querySelector<HTMLElement>('[role="tooltip"]');

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("DbInfoTip", () => {
  it("shows the tip on focus and links it to the button", async () => {
    const button = mount();
    expect(tip()).toBeNull();

    button.dispatchEvent(new FocusEvent("focus"));
    await nextTick();

    expect(tip()?.textContent).toContain("Live tokens held by AI agents.");
    expect(button.getAttribute("aria-describedby")).toBe(tip()?.id);
  });

  it("shows on hover and hides when the pointer leaves", async () => {
    const button = mount();
    const anchor = button.parentElement!;

    anchor.dispatchEvent(new MouseEvent("mouseenter"));
    await nextTick();
    expect(tip()).not.toBeNull();

    anchor.dispatchEvent(new MouseEvent("mouseleave"));
    await nextTick();
    expect(tip()).toBeNull();
  });

  it("opens on a tap and hides on Escape", async () => {
    const button = mount();

    button.click();
    await nextTick();
    expect(tip()).not.toBeNull();

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await nextTick();
    expect(tip()).toBeNull();
  });

  it("hides on a tap elsewhere", async () => {
    const button = mount();
    button.click();
    await nextTick();

    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await nextTick();
    expect(tip()).toBeNull();
  });

  it("stays open for a tap on itself", async () => {
    const button = mount();
    button.click();
    await nextTick();

    button.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await nextTick();
    expect(tip()).not.toBeNull();
  });

  it("stays open for a key other than Escape", async () => {
    const button = mount();
    button.click();
    await nextTick();

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    await nextTick();
    expect(tip()).not.toBeNull();
  });

  it("flips above the button near the bottom of the screen", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      top: window.innerHeight - 20,
      bottom: window.innerHeight - 4,
      left: 100,
      width: 16,
    } as DOMRect);
    const button = mount();
    button.click();
    await nextTick();
    expect(tip()!.style.top).toBe(`${window.innerHeight - 26}px`);
  });

  it("places nothing once it is gone before the tip renders", async () => {
    const button = mount();
    const onError = vi.fn();
    app!.config.errorHandler = onError;
    button.click();
    await nextTick();
    app!.unmount();
    app = null;
    await nextTick();
    expect(onError).not.toHaveBeenCalled();
  });
});
