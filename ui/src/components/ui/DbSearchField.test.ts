import { createApp, h, ref } from "vue";
import { afterEach, describe, expect, it } from "vitest";
import DbSearchField from "./DbSearchField.vue";

let app: ReturnType<typeof createApp> | null = null;

function mount(initial = "") {
  const query = ref(initial);
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({
    render: () =>
      h(DbSearchField, {
        modelValue: query.value,
        placeholder: "Filter keys",
        "onUpdate:modelValue": (value: string) => (query.value = value),
      }),
  });
  app.mount(host);
  return { query, input: host.querySelector("input")! };
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("DbSearchField", () => {
  it("names the field by its placeholder when it has no label", () => {
    const { input } = mount();
    expect(input.getAttribute("aria-label")).toBe("Filter keys");
  });

  it("reports what is typed", () => {
    const { query, input } = mount();
    input.value = "API";
    input.dispatchEvent(new Event("input"));
    expect(query.value).toBe("API");
  });

  it("clears on Escape", () => {
    const { query, input } = mount("API");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(query.value).toBe("");
  });
});
