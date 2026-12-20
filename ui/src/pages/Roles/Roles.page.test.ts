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

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("vue-router", () => ({ useRouter: () => ({ push }) }));
vi.mock("~/services/roles.api", async (original) => ({
  ...(await original<typeof rolesApi>()),
  fetchRoles: vi.fn(),
  deleteRole: vi.fn(),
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

import RolesPage from "./Roles.page.vue";

/** Custom, unheld, and described. */
const deployer = roleFixture({
  id: "rol_deployer",
  name: "Deployer",
  builtin: false,
  members: 0,
  description: "Ships releases",
});

let app: ReturnType<typeof createApp> | null = null;

async function mountPage(): Promise<HTMLElement> {
  signInAs([], { adminId: "usr_root", role: "root" });
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(RolesPage) });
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

function dialogButton(text: string): HTMLButtonElement | undefined {
  return Array.from(
    document.querySelectorAll<HTMLButtonElement>("[role='dialog'] button"),
  ).find((candidate) => candidate.textContent?.trim() === text);
}

async function click(element: HTMLElement | undefined | null): Promise<void> {
  expect(element).toBeTruthy();
  element!.click();
  await settle();
  await nextTick();
}

async function pick(role: string, item: string): Promise<void> {
  await click(
    document.querySelector<HTMLElement>(
      `button[aria-label="Actions for ${role}"]`,
    ),
  );
  await click(button(item));
}

beforeEach(() => {
  vi.mocked(rolesApi.fetchRoles).mockResolvedValue([
    viewerRole,
    adminRole,
    memberRole,
    agentRole,
    deployer,
  ]);
  vi.mocked(rolesApi.deleteRole).mockResolvedValue();
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("Roles page", () => {
  it("shows a skeleton while the roles load", async () => {
    vi.mocked(rolesApi.fetchRoles).mockReturnValue(new Promise(() => {}));
    const host = await mountPage();
    expect(
      host.querySelectorAll("[aria-hidden='true'].animate-pulse").length,
    ).toBeGreaterThan(0);
    expect(document.querySelector("[data-testid='roles-table']")).toBeNull();
  });

  it("says so when the roles can't load", async () => {
    vi.mocked(rolesApi.fetchRoles).mockRejectedValue(
      new ApiError(500, { INTERNAL: "Roles are down." }),
    );
    const host = await mountPage();
    expect(host.textContent).toContain("Roles are down.");
  });

  it("lists built-in and custom roles", async () => {
    await mountPage();
    expect(document.querySelectorAll("[data-testid='role-row']")).toHaveLength(
      5,
    );
  });

  it("shows a role's description", async () => {
    const host = await mountPage();
    expect(host.textContent).toContain("Ships releases");
  });

  it("says which roles sign in with tokens only", async () => {
    const host = await mountPage();
    expect(host.textContent).toContain("Token only");
  });

  it("names a single holder", async () => {
    const host = await mountPage();
    expect(host.textContent).toMatch(/\b1 holder(?!s)/);
  });

  it("counts other numbers of holders in the plural", async () => {
    const host = await mountPage();
    expect(host.textContent).toContain("0 holders");
  });

  it("starts a new role", async () => {
    await mountPage();
    await click(document.querySelector("[data-testid='new-role']"));
    expect(push).toHaveBeenCalledWith({ name: "role-new" });
  });

  it("views a built-in role", async () => {
    await mountPage();
    await pick("Member", "View");
    expect(push).toHaveBeenCalledWith({
      name: "role",
      params: { roleId: "rol_member" },
    });
  });

  it("duplicates a built-in role", async () => {
    await mountPage();
    await pick("Member", "Duplicate");
    expect(push).toHaveBeenCalledWith({
      name: "role-new",
      query: { from: "rol_member" },
    });
  });

  it("opens a custom role to edit", async () => {
    await mountPage();
    await pick("Deployer", "Edit");
    expect(push).toHaveBeenCalledWith({
      name: "role",
      params: { roleId: "rol_deployer" },
    });
  });

  it("deletes an unheld custom role", async () => {
    await mountPage();
    await pick("Deployer", "Delete role");
    expect(document.body.textContent).toContain("Nobody holds this role.");

    const input = document.querySelector<HTMLInputElement>(
      "[role='dialog'] input",
    )!;
    input.value = "Deployer";
    input.dispatchEvent(new Event("input"));
    await nextTick();
    await click(dialogButton("Delete role"));
    expect(rolesApi.deleteRole).toHaveBeenCalledWith("rol_deployer");
  });

  it("explains who still holds a custom role and cancels", async () => {
    await mountPage();
    await pick("Viewer", "Delete role");
    expect(document.body.textContent).toContain("1 account holds this role.");
    await click(dialogButton("Cancel"));
    expect(document.querySelector("[role='dialog']")).toBeNull();
  });

  it("says how many accounts hold a busier role", async () => {
    vi.mocked(rolesApi.fetchRoles).mockResolvedValue([
      { ...deployer, members: 3 },
    ]);
    await mountPage();
    await pick("Deployer", "Delete role");
    expect(document.body.textContent).toContain("3 accounts hold this role.");
  });
});
