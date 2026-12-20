import { afterEach, describe, expect, it, vi } from "vitest";
import { useSingleKeyShortcut } from "./single-key-shortcut";
import { mountController } from "~/tests/mount-controller";

function press(key: string, init: KeyboardEventInit = {}, target?: Element) {
  (target ?? document.body).dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, ...init }),
  );
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("useSingleKeyShortcut", () => {
  it("runs on the bare key", () => {
    const handler = vi.fn();
    mountController(() => useSingleKeyShortcut("e", handler));

    press("e");
    press("E");

    expect(handler).toHaveBeenCalledTimes(2);
  });

  function onPage(tag: string, attributes: Record<string, string> = {}) {
    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) {
      element.setAttribute(name, value);
    }
    document.body.append(element);
    return element;
  }

  it.each([
    ["Cmd is held", () => press("e", { metaKey: true })],
    ["Ctrl is held", () => press("e", { ctrlKey: true })],
    ["Alt is held", () => press("e", { altKey: true })],
    ["the key repeats", () => press("e", { repeat: true })],
    ["another key is pressed", () => press("r")],
    ["typing in a field", () => press("e", {}, onPage("input"))],
    [
      "typing in an editable area",
      () => press("e", {}, onPage("div", { contenteditable: "true" })),
    ],
    [
      "the page already handled the key",
      () => {
        const target = onPage("div");
        target.addEventListener("keydown", (event) => event.preventDefault());
        press("e", { cancelable: true }, target);
      },
    ],
  ])("ignores the key when %s", (_, act) => {
    const handler = vi.fn();
    mountController(() => useSingleKeyShortcut("e", handler));

    act();

    expect(handler).not.toHaveBeenCalled();
  });

  it.each(["dialog", "menu"])("pauses while a %s is open", (role) => {
    const handler = vi.fn();
    mountController(() => useSingleKeyShortcut("e", handler));
    const overlay = document.createElement("div");
    overlay.setAttribute("role", role);
    document.body.append(overlay);

    press("e");

    expect(handler).not.toHaveBeenCalled();
  });

  it("stops listening when its owner unmounts", () => {
    const handler = vi.fn();
    const { unmount } = mountController(() =>
      useSingleKeyShortcut("e", handler),
    );

    unmount();
    press("e");

    expect(handler).not.toHaveBeenCalled();
  });
});
