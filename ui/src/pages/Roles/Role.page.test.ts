/* eslint-disable vue/one-component-per-file */
import { createApp, defineComponent, h, nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installQueryLayer } from "~/tests/pinia";
import * as rolesApi from "~/services/roles.api";
import { ApiError } from "~/services/http.client";
import {
  adminRole,
  agentRole,
  memberRole,
  roleFixture,
  settle,
  signInAs,
  viewerRole,
} from "~/tests/people";

const { route, push } = await vi.hoisted(async () => {
  const { reactive } = await import("vue");
  return {
    route: reactive({
      name: "role-new" as string,
      params: {} as Record<string, string>,
      query: {} as Record<string, string>,
    }),
    push: vi.fn(),
  };
});

vi.mock("vue-router", () => ({
  useRoute: () => route,
  useRouter: () => ({ push }),
}));
vi.mock("~/services/roles.api", async (original) => ({
  ...(await original<typeof rolesApi>()),
  fetchRoles: vi.fn(),
  createRole: vi.fn(),
  updateRole: vi.fn(),
}));
vi.mock("~/layouts", async () => {
  const { defineComponent: define, h: render } = await import("vue");
  return {
    DashboardLayout: define({
      setup(_, { slots }) {
        return () => render("div", slots.default?.());
      },
    }),
  };
});

import RolePage from "./Role.page.vue";

/** A custom role two people hold, with audit-only tokens. */
const auditor = roleFixture({
  id: "rol_auditor",
  name: "Auditor",
  builtin: false,
  members: 2,
  tokenScope: "audit",
  maxLevel: "metadata",
});
/** A custom role whose tokens write, for a week at most. */
const writer = roleFixture({
  id: "rol_writer",
  name: "Writer",
  builtin: false,
  maxLevel: "write",
  tokenMaxLevel: "write",
  tokenMaxTtlDays: 7,
  tokenDefaultTtlDays: 7,
});
/** A custom role one person holds. */
const solo = roleFixture({
  id: "rol_solo",
  name: "Solo",
  builtin: false,
  members: 1,
});

let app: ReturnType<typeof createApp> | null = null;

async function mountAt(
  name: string,
  params: Record<string, string> = {},
  query: Record<string, string> = {},
): Promise<HTMLElement> {
  Object.assign(route, { name, params, query });
  signInAs([], { adminId: "usr_root", role: "root" });
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(RolePage) });
  installQueryLayer(app);
  app.config.globalProperties.$router = {
    push,
  } as unknown as typeof app.config.globalProperties.$router;
  app.component(
    "RouterLink",
    defineComponent({
      props: { to: { type: [Object, String], required: true } },
      setup(_, { slots, attrs }) {
        return () => h("a", { ...attrs, href: "#" }, slots.default?.());
      },
    }),
  );
  app.mount(host);
  await settle();
  await settle();
  return host;
}

function button(text: string): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === text,
  );
}

function testId(id: string): HTMLElement | null {
  return document.querySelector(`[data-testid="${id}"]`);
}

/** The choice labelled `label` in the segment named `group`. */
function radio(group: string, label: string): HTMLElement | undefined {
  return Array.from(
    document.querySelectorAll<HTMLElement>(
      `[role='radiogroup'][aria-label='${group}'] [role='radio']`,
    ),
  ).find((choice) => choice.textContent?.trim() === label);
}

function select(label: string): HTMLSelectElement {
  const tag = Array.from(document.querySelectorAll("label")).find(
    (candidate) => candidate.textContent?.trim() === label,
  )!;
  return document.getElementById(tag.htmlFor) as HTMLSelectElement;
}

async function change(field: HTMLSelectElement, value: string): Promise<void> {
  field.value = value;
  field.dispatchEvent(new Event("change"));
  await settle();
}

async function typeName(value: string): Promise<void> {
  const input = document.querySelector<HTMLInputElement>(
    "input[name='roleName']",
  )!;
  input.value = value;
  input.dispatchEvent(new Event("input"));
  await settle();
}

async function click(element: HTMLElement | undefined | null): Promise<void> {
  expect(element).toBeTruthy();
  element!.click();
  await settle();
  await nextTick();
}

beforeEach(() => {
  vi.mocked(rolesApi.fetchRoles).mockResolvedValue([
    adminRole,
    memberRole,
    agentRole,
    viewerRole,
    auditor,
    solo,
  ]);
  vi.mocked(rolesApi.createRole).mockResolvedValue(viewerRole);
  vi.mocked(rolesApi.updateRole).mockResolvedValue(viewerRole);
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("Role page", () => {
  it("shows a skeleton while the role list loads", async () => {
    vi.mocked(rolesApi.fetchRoles).mockReturnValue(new Promise(() => {}));
    const host = await mountAt("role-new");
    expect(
      host.querySelectorAll("[aria-hidden='true'].animate-pulse").length,
    ).toBeGreaterThan(0);
    expect(testId("role-editor")).toBeNull();
  });

  it("says so when the roles can't load and tries again", async () => {
    vi.mocked(rolesApi.fetchRoles).mockRejectedValue(
      new ApiError(500, { INTERNAL: "Roles are down." }),
    );
    const host = await mountAt("role-new");
    expect(host.textContent).toContain("Roles are down.");

    await click(button("Try again"));
    expect(rolesApi.fetchRoles).toHaveBeenCalledTimes(2);
  });

  it("says when the role is gone and goes back", async () => {
    const host = await mountAt("role", { roleId: "rol_missing" });
    expect(host.textContent).toContain("That role doesn't exist any more.");

    await click(button("Back to roles"));
    expect(push).toHaveBeenCalledWith({ name: "roles" });
  });

  it("counts the one account that holds a built-in role", async () => {
    const host = await mountAt("role", { roleId: "rol_member" });
    expect(host.textContent).toContain("1 account holds this role.");
  });

  it("shows where a built-in role's tokens reach", async () => {
    await mountAt("role", { roleId: "rol_member" });
    expect(testId("token-policy")?.textContent).toContain("Project data");
  });

  it("offers no save on a built-in role", async () => {
    await mountAt("role", { roleId: "rol_member" });
    expect(testId("save-role")).toBeNull();
  });

  it("duplicates a built-in role", async () => {
    await mountAt("role", { roleId: "rol_member" });
    await click(testId("duplicate-role"));
    expect(push).toHaveBeenCalledWith({
      name: "role-new",
      query: { from: "rol_member" },
    });
  });

  it("shows a built-in role whose tokens reach only the audit log", async () => {
    vi.mocked(rolesApi.fetchRoles).mockResolvedValue([
      { ...memberRole, tokenScope: "audit" },
    ]);
    await mountAt("role", { roleId: "rol_member" });
    expect(testId("token-policy")?.textContent).toContain("The audit log only");
  });

  it("names how many people hold a custom role", async () => {
    const host = await mountAt("role", { roleId: "rol_auditor" });
    expect(host.textContent).toContain("2 accounts hold this role.");
  });

  it("warns that a change reaches every holder", async () => {
    const host = await mountAt("role", { roleId: "rol_auditor" });
    expect(host.textContent).toContain("Changes apply to all 2 holders on");
  });

  it("saves the reach, token settings, capabilities and lifetime picked", async () => {
    await mountAt("role", { roleId: "rol_auditor" });
    await click(radio("Reaches at most", "Write"));
    await change(select("Tokens reach"), "data");
    await click(radio("Tokens can", "Write"));
    await click(radio("Longest lifetime", "90 days"));
    const usersView = Array.from(
      document.querySelectorAll<HTMLElement>("[data-testid='capability']"),
    )
      .find((row) => row.textContent?.includes("users.view"))!
      .querySelector("input")!;
    usersView.checked = true;
    usersView.dispatchEvent(new Event("change"));
    await settle();

    await click(testId("save-role"));
    expect(rolesApi.updateRole).toHaveBeenCalledWith(
      "rol_auditor",
      expect.objectContaining({
        maxLevel: "write",
        tokenScope: "data",
        tokenMaxLevel: "write",
        capabilities: ["users.view", "tokens.personal"],
        tokenMaxTtlDays: 90,
      }),
    );
  });

  it("shows a built-in role's write tokens as Write", async () => {
    await mountAt("role", { roleId: "rol_ai_agent" });
    expect(testId("token-policy")?.textContent).toMatch(/Tokens can\s*Write/);
  });

  it("picks a custom role's write token level in the editor", async () => {
    vi.mocked(rolesApi.fetchRoles).mockResolvedValue([writer]);
    await mountAt("role", { roleId: "rol_writer" });
    expect(radio("Tokens can", "Write")?.getAttribute("aria-checked")).toBe(
      "true",
    );
  });

  it("picks a custom role's own lifetime in the editor", async () => {
    vi.mocked(rolesApi.fetchRoles).mockResolvedValue([writer]);
    await mountAt("role", { roleId: "rol_writer" });
    expect(
      radio("Longest lifetime", "7 days")?.getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("names a single holder", async () => {
    const host = await mountAt("role", { roleId: "rol_solo" });
    expect(host.textContent).toContain("Changes apply to all 1 holder on");
  });

  it("tells a new role nobody holds it yet", async () => {
    const host = await mountAt("role-new");
    expect(host.textContent).toContain(
      "Nobody holds it until you give it to someone.",
    );
  });

  it("asks for a name before saving", async () => {
    const host = await mountAt("role-new");
    await click(testId("save-role"));
    expect(host.textContent).toContain("Enter a role name.");
    expect(rolesApi.createRole).not.toHaveBeenCalled();
  });

  it("creates the role with the name typed", async () => {
    await mountAt("role-new");
    await typeName("Deployer");
    await click(testId("save-role"));
    expect(rolesApi.createRole).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Deployer" }),
    );
  });

  it("shows why a save failed", async () => {
    vi.mocked(rolesApi.createRole).mockRejectedValue(
      new ApiError(500, { INTERNAL: "Could not save." }),
    );
    const host = await mountAt("role-new");
    await typeName("Deployer");
    await click(testId("save-role"));
    expect(host.textContent).toContain("Could not save.");
  });

  it("names the role a duplicate starts from", async () => {
    await mountAt("role-new", {}, { from: "rol_admin" });
    expect(document.body.textContent).toContain("New role from Admin");
  });

  it("drops the token policy when personal tokens are unticked", async () => {
    await mountAt("role-new", {}, { from: "rol_admin" });
    const tokens = Array.from(
      document.querySelectorAll<HTMLElement>("[data-testid='capability']"),
    ).find((row) => row.textContent?.includes("tokens.personal"))!;
    const box = tokens.querySelector("input")!;
    box.checked = false;
    box.dispatchEvent(new Event("change"));
    await settle();
    expect(testId("token-policy")).toBeNull();
  });

  it("goes back to the roles on Cancel", async () => {
    await mountAt("role-new");
    await click(button("Cancel"));
    expect(push).toHaveBeenCalledWith({ name: "roles" });
    expect(rolesApi.createRole).not.toHaveBeenCalled();
  });
});
