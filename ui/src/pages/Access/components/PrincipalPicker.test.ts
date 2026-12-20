import { createApp, h, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { settle } from "~/tests/people";
import type { PrincipalChoice } from "~/pages/Access/GiveAccess.controller";
import PrincipalPicker from "./PrincipalPicker.vue";

const choice = (overrides: Partial<PrincipalChoice>): PrincipalChoice => ({
  type: "user",
  id: "usr_maya",
  label: "maya@dopbase.com",
  group: "people",
  detail: "Member",
  current: null,
  environmentGrants: 0,
  ...overrides,
});

const many: PrincipalChoice[] = [
  choice({ type: "group", id: "grp_a", label: "Backend", group: "groups" }),
  choice({
    type: "agent",
    id: "usr_bot",
    label: "review-bot",
    group: "agents",
  }),
  ...Array.from({ length: 5 }, (_, index) =>
    choice({ id: `usr_${index}`, label: `p${index}@dopbase.com` }),
  ),
];

let app: ReturnType<typeof createApp> | null = null;

function mountPicker(
  choices: PrincipalChoice[],
  visible: PrincipalChoice[],
  modelValue = "",
  agentsOnly = false,
) {
  const filter = ref("");
  const onPick = vi.fn();
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({
    render: () =>
      h(PrincipalPicker, {
        choices,
        visible,
        modelValue,
        agentsOnly,
        filter: filter.value,
        "onUpdate:filter": (value: string) => (filter.value = value),
        "onUpdate:modelValue": onPick,
      }),
  });
  app.mount(host);
  return { filter, onPick };
}

const pickerButton = () =>
  document.querySelector<HTMLButtonElement>(
    '[data-testid="principal-picker"]',
  )!;
const searchInput = () =>
  document.querySelector<HTMLInputElement>(
    '[data-testid="principal-search"] input',
  )!;

function typeSearch(value: string): void {
  searchInput().value = value;
  searchInput().dispatchEvent(new Event("input"));
}

function choiceLabels(): string[] {
  return Array.from(
    document.querySelectorAll('[data-testid="principal-choice"]'),
  ).map((item) => item.textContent!.trim());
}

async function openMenu(): Promise<void> {
  document
    .querySelector<HTMLButtonElement>('[data-testid="principal-picker"]')!
    .click();
  await settle();
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("PrincipalPicker", () => {
  it("shows who is chosen on the button", () => {
    mountPicker(many, many, "group:grp_a");
    expect(pickerButton().textContent).toContain("Backend");
  });

  it("writes what is typed in the search to the filter", async () => {
    const { filter } = mountPicker(many, many);
    await openMenu();
    typeSearch("rev");
    expect(filter.value).toBe("rev");
  });

  it("lists only the visible choices", async () => {
    mountPicker(many, [many[1]!]);
    await openMenu();
    const labels = choiceLabels();
    expect(labels).toHaveLength(1);
    expect(labels[0]).toContain("review-bot");
  });

  it("reports the key picked and clears the filter", async () => {
    const { filter, onPick } = mountPicker(many, many);
    await openMenu();
    typeSearch("rev");
    Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        '[data-testid="principal-choice"]',
      ),
    )
      .find((item) => item.textContent?.includes("review-bot"))!
      .click();
    expect(onPick).toHaveBeenCalledWith("agent:usr_bot");
    expect(filter.value).toBe("");
  });

  it("says when nobody matches the search", async () => {
    mountPicker(many, []);
    await openMenu();
    typeSearch("zzz");
    await settle();
    expect(document.body.textContent).toContain('Nobody matches "zzz".');
  });

  it("asks for an AI agent when only agents can be picked", async () => {
    mountPicker(many, many, "", true);
    expect(pickerButton().textContent).toContain("Choose an AI agent");
    await openMenu();
    expect(searchInput().placeholder).toBe("Search AI agents");
  });

  it("says when there's nobody to list", async () => {
    mountPicker([], []);
    await openMenu();
    expect(document.body.textContent).toContain("There's nobody you can list.");
  });
});
