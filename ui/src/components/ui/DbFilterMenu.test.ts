import { createApp, h, nextTick, ref } from "vue";
import { afterEach, describe, expect, it } from "vitest";
import DbFilterMenu from "./DbFilterMenu.vue";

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

describe("DbFilterMenu", () => {
  const options = [
    { value: "rol_admin", label: "Admin" },
    { value: "rol_member", label: "Member" },
  ];

  it("offers the choices from an empty chip and reports the pick", async () => {
    const value = ref<string | null>(null);
    const host = mount(() =>
      h(DbFilterMenu, {
        label: "Role",
        options,
        modelValue: value.value,
        "onUpdate:modelValue": (next: string | null) => (value.value = next),
      }),
    );
    const trigger = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Filter by Role"]',
    )!;
    expect(trigger.textContent).toContain("Role");
    trigger.click();
    await nextTick();
    await nextTick();
    const items = Array.from(
      document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    );
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      "Admin",
      "Member",
    ]);
    items[1]!.click();
    await nextTick();
    expect(value.value).toBe("rol_member");
  });

  it("reads Role: Member once set, and × clears it", async () => {
    const value = ref<string | null>("rol_member");
    const host = mount(() =>
      h(DbFilterMenu, {
        label: "Role",
        options,
        modelValue: value.value,
        "onUpdate:modelValue": (next: string | null) => (value.value = next),
      }),
    );
    const chip = host.querySelector('[data-testid="filter-chip"]')!;
    expect(chip.textContent?.replace(/\s+/g, " ").trim()).toBe("Role: Member");
    host
      .querySelector<HTMLButtonElement>(
        'button[aria-label="Clear Role filter"]',
      )!
      .click();
    await nextTick();
    expect(value.value).toBeNull();
    expect(host.querySelector('[data-testid="filter-chip"]')).toBeNull();
  });

  it("shows the empty chip when the value matches no option", () => {
    const host = mount(() =>
      h(DbFilterMenu, { label: "Role", options, modelValue: "rol_gone" }),
    );
    expect(host.querySelector('[data-testid="filter-chip"]')).toBeNull();
    expect(
      host.querySelector('button[aria-label="Filter by Role"]'),
    ).not.toBeNull();
  });
});
