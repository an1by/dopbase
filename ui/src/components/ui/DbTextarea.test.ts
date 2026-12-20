import { createApp, h } from "vue";
import { afterEach, describe, expect, it } from "vitest";
import DbTextarea from "./DbTextarea.vue";

let app: ReturnType<typeof createApp> | null = null;

function mountTextarea(props: Record<string, unknown>): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp(() => h(DbTextarea, { modelValue: "", ...props }));
  app.mount(host);
  return host;
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("DbTextarea", () => {
  it("marks the field invalid while there is an error", () => {
    const host = mountTextarea({ label: "Value", error: "Enter a value." });
    expect(host.querySelector("textarea")!.getAttribute("aria-invalid")).toBe(
      "true",
    );
  });

  it("shows the error in place of the hint", () => {
    const host = mountTextarea({
      label: "Value",
      hint: "Paste the file.",
      error: "Enter a value.",
    });
    expect(host.textContent).toContain("Enter a value.");
    expect(host.textContent).not.toContain("Paste the file.");
  });

  it("marks a required field on its label", () => {
    const host = mountTextarea({ label: "Value", required: true });
    expect(host.querySelector("label span")?.textContent).toBe("*");
  });

  it("shows a hint without a label", () => {
    const host = mountTextarea({ hint: "Paste the file." });
    expect(host.querySelector("label")).toBeNull();
    expect(host.textContent).toContain("Paste the file.");
  });
  it("leaves the required mark off an optional field", () => {
    const host = mountTextarea({ label: "Notes" });
    expect(host.querySelector("label")?.textContent?.trim()).toBe("Notes");
  });
});
