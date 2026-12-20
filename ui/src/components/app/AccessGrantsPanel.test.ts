/* eslint-disable vue/one-component-per-file */
import { createApp, defineComponent, h } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installQueryLayer } from "~/tests/pinia";
import * as accessApi from "~/services/access.api";
import type { GrantPrincipal } from "~/utils/level";
import { grantFixture, settle, signInAs } from "~/tests/people";
import AccessGrantsPanel from "./AccessGrantsPanel.vue";

vi.mock("~/services/access.api", async (original) => ({
  ...(await original<typeof accessApi>()),
  removeGrant: vi.fn(),
  setGrant: vi.fn(),
}));

const maya: GrantPrincipal = {
  type: "user",
  id: "usr_maya",
  label: "maya@dopbase.com",
  maxLevel: "project_manager",
};

const direct = grantFixture({ id: "grt_pay", level: "write" });
const prodOverride = grantFixture({
  id: "grt_prod",
  scopeType: "environment",
  scopeId: "env_prod",
  scopeLabel: "payments/prod",
  level: "metadata",
});
const qaBlocked = grantFixture({
  id: "grt_qa",
  scopeType: "environment",
  scopeId: "env_qa",
  scopeLabel: "payments/qa",
  level: "none",
});
const viaBackend = grantFixture({
  id: "grt_search",
  principalType: "group",
  principalId: "grp_backend",
  principalLabel: "Backend",
  scopeId: "prj_search",
  scopeLabel: "search",
  projectId: "prj_search",
  level: "read",
});
const everywhere = grantFixture({
  id: "grt_all",
  scopeType: "all",
  scopeId: "",
  scopeLabel: "",
  projectId: "",
  level: "metadata",
});

const router = { push: vi.fn() };
let app: ReturnType<typeof createApp> | null = null;

function mountPanel(
  grants: accessApi.Grant[],
  { readOnly = false, summary = "", onChanged = vi.fn() } = {},
) {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({
    render: () =>
      h(AccessGrantsPanel, {
        principal: maya,
        grants,
        giveTo: { name: "user-access-give", params: { userId: "usr_maya" } },
        summary,
        readOnly,
        onChanged,
      }),
  });
  app.component(
    "RouterLink",
    defineComponent({
      props: { to: { type: [Object, String], required: true } },
      setup(_, { slots, attrs }) {
        return () => h("a", { ...attrs, href: "#" }, slots.default?.());
      },
    }),
  );
  app.config.globalProperties.$router = router as never;
  installQueryLayer(app);
  app.mount(host);
  return { host, onChanged };
}

const byTestId = (id: string) =>
  document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

function button(text: string): HTMLButtonElement {
  const found = Array.from(document.querySelectorAll("button")).filter(
    (candidate) => candidate.textContent?.trim().includes(text),
  );
  if (found.length === 0) throw new Error(`No button "${text}"`);
  return found.at(-1)!;
}

async function pick(menuLabel: string, item: string): Promise<void> {
  document
    .querySelector<HTMLButtonElement>(`button[aria-label="${menuLabel}"]`)!
    .click();
  await settle();
  button(item).click();
  await settle();
}

function setChecked(box: HTMLInputElement, on: boolean): void {
  box.checked = on;
  box.dispatchEvent(new Event("change"));
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("AccessGrantsPanel", () => {
  it("names the principal in place of the table when they reach nothing", () => {
    signInAs([]);
    const { host } = mountPanel([]);

    expect(byTestId("grants-table")).toBeNull();
    expect(host.textContent).toContain("maya@dopbase.com");
  });

  it("shows the summary the page passes in", () => {
    signInAs([]);
    const { host } = mountPanel([direct], { summary: "Heads up." });

    expect(host.textContent).toContain("Heads up.");
  });

  it("opens Give access for this principal", () => {
    signInAs([]);
    mountPanel([]);

    byTestId("give-access")!.click();
    expect(router.push).toHaveBeenCalledWith({
      name: "user-access-give",
      params: { userId: "usr_maya" },
    });
  });

  it("lists a row for every grant", () => {
    signInAs([]);
    const { host } = mountPanel([
      direct,
      prodOverride,
      qaBlocked,
      viaBackend,
      everywhere,
    ]);

    expect(host.querySelectorAll('[data-testid="grant-row"]')).toHaveLength(5);
  });

  it("names the group a grant comes through", () => {
    signInAs([]);
    const { host } = mountPanel([direct, viaBackend]);

    const rows = host.querySelectorAll('[data-testid="grant-row"]');
    expect(rows[1]?.textContent).toContain("Backend");
    expect(rows[0]?.textContent).not.toContain("Backend");
  });

  it("shows a blocked environment as having no access, not a level", () => {
    signInAs([]);
    mountPanel([direct, qaBlocked]);

    const item = byTestId("grant-override")!;
    expect(item.querySelector('[aria-label^="In qa"]')).toBeNull();
    expect(item.textContent).toContain("No access");
  });

  it("says no project matches the filter, quoting it", async () => {
    signInAs([]);
    const { host } = mountPanel([direct, viaBackend]);

    const search = host.querySelector<HTMLInputElement>(
      'input[type="search"]',
    )!;
    search.value = " nowhere ";
    search.dispatchEvent(new Event("input"));
    await settle();
    expect(host.querySelectorAll('[data-testid="grant-row"]')).toHaveLength(0);
    expect(host.textContent).toContain('"nowhere"');
  });

  it("opens the group and project behind a row", async () => {
    signInAs([]);
    mountPanel([viaBackend, direct]);

    await pick("Actions for search", "Open group");
    expect(router.push).toHaveBeenCalledWith({
      name: "group",
      params: { groupId: "grp_backend" },
    });
    await pick("Actions for payments", "Open project");
    expect(router.push).toHaveBeenLastCalledWith({
      name: "project",
      params: { projectRef: "payments" },
    });
  });

  it("changes a grant's level, closes the dialog and tells the page", async () => {
    vi.mocked(accessApi.setGrant).mockResolvedValue(direct);
    signInAs([]);
    const { onChanged } = mountPanel([direct]);

    await pick("Actions for payments", "Change level");
    byTestId("change-access-dialog")!.dispatchEvent(new Event("submit"));
    await settle();
    expect(byTestId("change-access-dialog")).toBeNull();
    expect(onChanged).toHaveBeenCalledOnce();
  });

  it("closes the change dialog on Cancel", async () => {
    signInAs([]);
    mountPanel([direct]);

    await pick("Actions for payments", "Change level");
    button("Cancel").click();
    await settle();
    expect(byTestId("change-access-dialog")).toBeNull();
  });

  it("closes the remove confirm on Cancel without removing", async () => {
    signInAs([]);
    const { onChanged } = mountPanel([direct]);

    await pick("Actions for payments", "Remove access");
    button("Cancel").click();
    await settle();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(accessApi.removeGrant).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("removes one grant from its menu", async () => {
    vi.mocked(accessApi.removeGrant).mockResolvedValue(undefined);
    signInAs([]);
    const { onChanged } = mountPanel([direct]);

    await pick("Actions for payments", "Remove access");
    button("Remove access").click();
    await settle();
    expect(accessApi.removeGrant).toHaveBeenCalledWith("grt_pay");
    expect(onChanged).toHaveBeenCalledOnce();
  });

  it("selects every grant you can remove, and clears them", async () => {
    signInAs([]);
    const { host } = mountPanel([direct, prodOverride, viaBackend]);

    const all = host.querySelector<HTMLInputElement>(
      '[data-testid="select-all"] input',
    )!;
    setChecked(all, true);
    await settle();
    expect(byTestId("selection-bar")?.textContent).toContain("2 selected");
    button("Clear").click();
    await settle();
    expect(byTestId("selection-bar")).toBeNull();
  });

  it("removes only the selected grant", async () => {
    vi.mocked(accessApi.removeGrant).mockResolvedValue(undefined);
    signInAs([]);
    const { host } = mountPanel([direct, prodOverride, viaBackend]);

    setChecked(
      host.querySelector<HTMLInputElement>(
        'input[aria-label="Select payments/prod"]',
      )!,
      true,
    );
    await settle();
    byTestId("remove-selected")!.click();
    await settle();
    button("Remove access").click();
    await settle();
    expect(accessApi.removeGrant).toHaveBeenCalledOnce();
    expect(accessApi.removeGrant).toHaveBeenCalledWith("grt_prod");
  });

  it("hides changes from a read-only viewer", () => {
    signInAs([]);
    const { host } = mountPanel([direct], { readOnly: true });

    expect(byTestId("give-access")).toBeNull();
    expect(host.querySelector('[data-testid="select-all"]')).toBeNull();
  });
});
