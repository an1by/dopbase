/* eslint-disable vue/one-component-per-file */
import { createApp, h, nextTick, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import DbCodeInput from "./DbCodeInput.vue";

let app: ReturnType<typeof createApp> | null = null;

function mountInput(initial = "", error?: string) {
  const value = ref(initial);
  const completed: string[] = [];
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({
    render: () =>
      h(DbCodeInput, {
        modelValue: value.value,
        error,
        "onUpdate:modelValue": (next: string) => {
          value.value = next;
        },
        onComplete: (code: string) => completed.push(code),
      }),
  });
  app.mount(host);
  const boxes = () => [...host.querySelectorAll("input")];
  return { host, value, completed, boxes };
}

function type(box: HTMLInputElement, text: string): void {
  box.value = text;
  box.dispatchEvent(new Event("input"));
}

function paste(box: HTMLInputElement, text: string): void {
  const event = new Event("paste", { cancelable: true }) as ClipboardEvent;
  Object.defineProperty(event, "clipboardData", {
    value: { getData: () => text },
  });
  box.dispatchEvent(event);
}

function press(box: HTMLInputElement, key: string): void {
  box.dispatchEvent(new KeyboardEvent("keydown", { key, cancelable: true }));
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("DbCodeInput", () => {
  it("draws one box per character with a dash between the halves", () => {
    const { host, boxes } = mountInput();
    expect(boxes()).toHaveLength(8);
    expect(host.querySelectorAll('[aria-hidden="true"]')).toHaveLength(1);
    expect(boxes()[0]?.getAttribute("aria-label")).toBe(
      "Code, character 1 of 8",
    );
  });

  it("puts the dash after the fourth box", () => {
    const { host, boxes } = mountInput();
    const dash = host.querySelector('[role="group"] [aria-hidden="true"]');
    expect(dash?.previousElementSibling).toBe(boxes()[3]);
    expect(dash?.nextElementSibling).toBe(boxes()[4]);
  });

  it("outlines every box in the error colour while there is an error", async () => {
    const { host, boxes } = mountInput("", "That code didn't match.");
    await nextTick();
    expect(
      boxes().every((box) => box.className.includes("border-crit/70")),
    ).toBe(true);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "That code didn't match.",
    );
  });

  it("upper-cases a typed letter", async () => {
    const { value, boxes } = mountInput();
    type(boxes()[0]!, "w");
    await nextTick();
    expect(value.value).toBe("W");
  });

  it("skips a letter the code can't contain", async () => {
    const { value, boxes } = mountInput("W");
    await nextTick();
    // A vowel is never part of a code.
    type(boxes()[1]!, "a");
    await nextTick();
    expect(value.value).toBe("W");
    expect(boxes()[1]?.value).toBe("");
  });

  it("moves to the next box after a typed letter", async () => {
    const { boxes } = mountInput();
    type(boxes()[0]!, "w");
    await nextTick();
    await nextTick();
    expect(document.activeElement).toBe(boxes()[1]);
  });

  it("fills every box from a pasted code in any format", async () => {
    const { value, completed, boxes } = mountInput();
    paste(boxes()[3]!, "wdjb-mjht");
    await nextTick();
    expect(value.value).toBe("WDJBMJHT");
    expect(completed).toEqual(["WDJBMJHT"]);
    expect(
      boxes()
        .map((box) => box.value)
        .join(""),
    ).toBe("WDJBMJHT");
  });

  it("moves back and clears with Backspace", async () => {
    const { value, boxes } = mountInput("WDJ");
    await nextTick();
    press(boxes()[3]!, "Backspace");
    await nextTick();
    expect(value.value).toBe("WD");
    expect(document.activeElement).toBe(boxes()[2]);
    press(boxes()[1]!, "Backspace");
    await nextTick();
    expect(value.value).toBe("W");
  });

  it("reports completion once the last box is typed", async () => {
    const { completed, boxes } = mountInput("WDJBMJH");
    await nextTick();
    type(boxes()[7]!, "t");
    await nextTick();
    expect(completed).toEqual(["WDJBMJHT"]);
  });

  it("takes several characters at once, as autofill types them", async () => {
    const { value, boxes } = mountInput();
    type(boxes()[0]!, "wdjb");
    await nextTick();
    expect(value.value).toBe("WDJB");
    await nextTick();
    expect(document.activeElement).toBe(boxes()[4]);
  });

  it("fills from the caret when part of a code is pasted", async () => {
    const { value, boxes } = mountInput("WD");
    await nextTick();
    paste(boxes()[2]!, "jb");
    await nextTick();
    expect(value.value).toBe("WDJB");
  });

  it("moves between boxes with the arrow keys, never past the code", async () => {
    const { boxes } = mountInput("WDJ");
    await nextTick();
    press(boxes()[2]!, "ArrowLeft");
    expect(document.activeElement).toBe(boxes()[1]);
    press(boxes()[1]!, "ArrowRight");
    expect(document.activeElement).toBe(boxes()[2]);
    press(boxes()[3]!, "ArrowRight");
    expect(document.activeElement).toBe(boxes()[3]);
  });

  it("lands on the first empty box when a later one is clicked", async () => {
    const { boxes } = mountInput("WD");
    await nextTick();
    boxes()[6]!.dispatchEvent(new FocusEvent("focus"));
    expect(document.activeElement).toBe(boxes()[2]);
  });

  it("selects a filled box's character when it's clicked", async () => {
    const { boxes } = mountInput("WD");
    await nextTick();
    const select = vi.spyOn(boxes()[0]!, "select");
    boxes()[0]!.dispatchEvent(new FocusEvent("focus"));
    expect(select).toHaveBeenCalled();
  });

  it("focuses the first empty box when it opens", async () => {
    const { boxes } = mountFocusable(true);
    await nextTick();
    expect(document.activeElement).toBe(boxes()[2]);
  });

  it("focuses the first empty box when asked", async () => {
    const { field, boxes } = mountFocusable(false);
    await nextTick();
    expect(document.activeElement).toBe(document.body);

    field.value!.focus();
    expect(document.activeElement).toBe(boxes()[2]);
  });
});

function mountFocusable(autofocus: boolean) {
  const field = ref<{ focus: () => void } | null>(null);
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({
    render: () => h(DbCodeInput, { modelValue: "WD", autofocus, ref: field }),
  });
  app.mount(host);
  return { field, boxes: () => [...host.querySelectorAll("input")] };
}
