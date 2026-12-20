import { createApp, h, nextTick, ref, type Ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import DbSwitch from "./DbSwitch.vue";

let app: ReturnType<typeof createApp> | null = null;

/** Mounts a switch on `model`; `onUpdate` decides whether the model moves. */
function mountSwitch(
  model: Ref<boolean>,
  onUpdate: (value: boolean) => void,
  props: { loading?: boolean } = {},
) {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({
    render: () =>
      h(DbSwitch, {
        modelValue: model.value,
        label: "Show references",
        ...props,
        "onUpdate:modelValue": onUpdate,
      }),
  });
  app.mount(host);
  const input = host.querySelector<HTMLInputElement>('input[role="switch"]')!;
  return { host, input };
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("DbSwitch", () => {
  it("stays unchecked when the parent keeps the model off", async () => {
    const { input } = mountSwitch(ref(false), () => {});

    input.click();
    await nextTick();

    expect(input.checked).toBe(false);
  });

  it("shows the new value once the parent takes it", async () => {
    const model = ref(false);
    const { input } = mountSwitch(model, (value) => (model.value = value));

    input.click();
    await nextTick();

    expect(input.checked).toBe(true);
  });

  it("ignores clicks while loading", () => {
    const onUpdate = vi.fn();
    const { input } = mountSwitch(ref(false), onUpdate, { loading: true });

    input.click();

    expect(onUpdate).not.toHaveBeenCalled();
  });

  it("puts the knob where it is going while loading", () => {
    const { host } = mountSwitch(ref(false), () => {}, { loading: true });

    expect(
      host
        .querySelector('[data-testid="switch-loading"]')!
        .parentElement!.classList.contains("translate-x-[17px]"),
    ).toBe(true);
  });

  it("stays at full strength while loading", () => {
    const { host } = mountSwitch(ref(false), () => {}, { loading: true });

    expect(host.querySelector("label")!.classList.contains("opacity-50")).toBe(
      false,
    );
  });
});
