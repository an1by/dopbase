import { createApp, h, nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DbExpand from "./DbExpand.vue";

/** The height the wrapper's content reports. */
let contentHeight = 0;
let observed: (() => void) | null = null;
let app: ReturnType<typeof createApp> | null = null;

class FakeResizeObserver {
  private readonly callback: () => void;
  constructor(callback: () => void) {
    this.callback = callback;
  }
  observe(): void {
    observed = this.callback;
  }
  disconnect(): void {
    observed = null;
  }
}

function mount(
  gap?: string,
  props: Record<string, unknown> = {},
  inner?: () => ReturnType<typeof h>,
): { host: HTMLElement } {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp(() =>
    h(
      DbExpand,
      { gap, ...props },
      inner ?? (() => h("p", { "data-testid": "body" }, "Hello")),
    ),
  );
  app.mount(host);
  return { host };
}

function wrapper(host: HTMLElement): HTMLElement {
  return host.firstElementChild as HTMLElement;
}

const realAnimate = HTMLElement.prototype.animate;

beforeEach(() => {
  contentHeight = 0;
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.hasAttribute("data-expand-content") ? contentHeight : 0;
    },
  );
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([
    {},
  ] as unknown as DOMRectList);
  HTMLElement.prototype.animate = vi.fn(
    () => ({ cancel: vi.fn() }) as unknown as Animation,
  );
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  HTMLElement.prototype.animate = realAnimate;
});

describe("DbExpand", () => {
  it("leaves the margin alone while empty without a gap", () => {
    contentHeight = 0;
    const { host } = mount();

    expect(wrapper(host).style.marginTop).toBe("");
  });

  it("cancels the parent's gap only while empty", async () => {
    contentHeight = 0;
    const { host } = mount("0.75rem");
    expect(wrapper(host).style.marginTop).toBe("calc(-1 * 0.75rem)");

    contentHeight = 20;
    observed?.();
    await nextTick();
    expect(wrapper(host).style.marginTop).toBe("");
  });

  it("slides from the old height to the new one", () => {
    contentHeight = 20;
    const { host } = mount();

    contentHeight = 64;
    observed?.();

    expect(HTMLElement.prototype.animate).toHaveBeenCalledWith(
      [{ height: "20px" }, { height: "64px" }],
      expect.objectContaining({ duration: expect.any(Number) }),
    );
    expect(wrapper(host).style.overflow).toBe("hidden");
  });

  it("doesn't move for people who ask for reduced motion", () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: true }) as MediaQueryList),
    );
    contentHeight = 20;
    const { host } = mount();

    contentHeight = 64;
    observed?.();

    expect(HTMLElement.prototype.animate).not.toHaveBeenCalled();
    expect(wrapper(host).style.overflow).toBe("");
  });

  it("slides open on first show when asked to", () => {
    contentHeight = 30;
    mount(undefined, { appear: true });

    expect(HTMLElement.prototype.animate).toHaveBeenCalledWith(
      [{ height: "0px" }, { height: "30px" }],
      expect.objectContaining({ duration: expect.any(Number) }),
    );
  });

  it("follows a wrapper inside that is already sliding", () => {
    contentHeight = 20;
    const { host } = mount(undefined, {}, () =>
      h("div", { "data-expanding": "" }),
    );

    contentHeight = 64;
    observed?.();

    expect(HTMLElement.prototype.animate).not.toHaveBeenCalled();
    expect(wrapper(host).style.overflow).toBe("");
  });

  it("follows when the text reflows to a new width", () => {
    let contentWidth = 400;
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
      () => contentWidth,
    );
    contentHeight = 20;
    mount();

    contentWidth = 300;
    contentHeight = 36;
    observed?.();

    expect(HTMLElement.prototype.animate).not.toHaveBeenCalled();
  });

  it("follows a textarea someone is typing in, so no line gets clipped", () => {
    contentHeight = 20;
    const { host } = mount(undefined, {}, () => h("textarea"));
    host.querySelector("textarea")!.focus();

    contentHeight = 40;
    observed?.();

    expect(HTMLElement.prototype.animate).not.toHaveBeenCalled();
  });

  it("doesn't move when it was hidden, as in a dialog that just opened", () => {
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue(
      [] as unknown as DOMRectList,
    );
    contentHeight = 0;
    mount();

    contentHeight = 64;
    observed?.();

    expect(HTMLElement.prototype.animate).not.toHaveBeenCalled();
  });
  it("slides where the browser has no matchMedia", () => {
    vi.stubGlobal("matchMedia", undefined);
    contentHeight = 20;
    mount();

    contentHeight = 64;
    observed?.();

    expect(HTMLElement.prototype.animate).toHaveBeenCalledWith(
      [{ height: "20px" }, { height: "64px" }],
      expect.anything(),
    );
  });

  it("starts a second slide from the height on screen", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      height: 42,
    } as DOMRect);
    contentHeight = 20;
    mount();

    contentHeight = 64;
    observed?.();
    contentHeight = 80;
    observed?.();

    expect(HTMLElement.prototype.animate).toHaveBeenLastCalledWith(
      [{ height: "42px" }, { height: "80px" }],
      expect.anything(),
    );
  });

  it("ignores the end of a slide that another one replaced", () => {
    const runs: Animation[] = [];
    HTMLElement.prototype.animate = vi.fn(() => {
      const run = { cancel: vi.fn() } as unknown as Animation;
      runs.push(run);
      return run;
    });
    contentHeight = 20;
    const { host } = mount();
    contentHeight = 64;
    observed?.();
    contentHeight = 80;
    observed?.();

    runs[0]!.onfinish?.(new Event("finish") as AnimationPlaybackEvent);
    expect(wrapper(host).style.overflow).toBe("hidden");
    runs[1]!.onfinish?.(new Event("finish") as AnimationPlaybackEvent);
    expect(wrapper(host).style.overflow).toBe("");
  });

  it("ignores a resize that keeps the height", () => {
    contentHeight = 20;
    mount();

    observed?.();

    expect(HTMLElement.prototype.animate).not.toHaveBeenCalled();
  });

  it("still shows its content where ResizeObserver is missing", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    contentHeight = 20;
    const { host } = mount();
    expect(host.querySelector('[data-testid="body"]')).not.toBeNull();
    expect(observed).toBeNull();
  });
});
