/* eslint-disable vue/one-component-per-file */
import { createApp, defineComponent, h } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installQueryLayer } from "~/tests/pinia";
import * as accessApi from "~/services/access.api";
import * as usersApi from "~/services/users.api";
import * as agentsApi from "~/services/agents.api";
import { ApiError } from "~/services/http.client";
import {
  grantFixture,
  groupDetailFixture,
  lead,
  maya,
  memberFixture,
  reviewBot,
  settle,
  signInAs,
} from "~/tests/people";

const { route, router } = await vi.hoisted(async () => {
  const { reactive } = await import("vue");
  return {
    route: reactive({
      name: "group" as string,
      params: { groupId: "grp_backend" } as Record<string, string>,
    }),
    router: { push: vi.fn() },
  };
});
vi.mock("vue-router", () => ({
  useRoute: () => route,
  useRouter: () => router,
}));
vi.mock("~/services/access.api", async (original) => ({
  ...(await original<typeof accessApi>()),
  fetchGroup: vi.fn(),
  removeGroupMember: vi.fn(),
  deleteGroup: vi.fn(),
  updateGroup: vi.fn(),
  addGroupMember: vi.fn(),
}));
vi.mock("~/services/users.api");
vi.mock("~/services/agents.api");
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

import GroupPage from "./Group.page.vue";

const detail = groupDetailFixture({
  members: [
    memberFixture(),
    memberFixture({
      id: "usr_bot",
      kind: "agent",
      email: "review-bot",
      addedBy: null,
    }),
  ],
  grants: [
    grantFixture({ principalType: "group", principalId: "grp_backend" }),
  ],
});

let app: ReturnType<typeof createApp> | null = null;

async function mountPage(): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(GroupPage) });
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
  await settle();
  return host;
}

const byTestId = (id: string) =>
  document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

function button(text: string): HTMLButtonElement {
  const found = Array.from(document.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim().includes(text),
  );
  if (!found) throw new Error(`No button "${text}"`);
  return found;
}

async function pick(menuLabel: string, item: string): Promise<void> {
  document
    .querySelector<HTMLButtonElement>(`button[aria-label="${menuLabel}"]`)!
    .click();
  await settle();
  button(item).click();
  await settle();
}

const ROLE = 1;

function roleCells(): string[] {
  return Array.from(
    document.querySelectorAll('[data-testid="member-row"]'),
  ).map((row) => row.querySelectorAll("td")[ROLE]!.textContent!.trim());
}

const confirmInput = () =>
  document.querySelector<HTMLInputElement>('input[placeholder="Backend"]');

function typeInto(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event("input"));
}

beforeEach(() => {
  route.name = "group";
  route.params = { groupId: "grp_backend" };
  vi.mocked(accessApi.fetchGroup).mockResolvedValue(detail);
  vi.mocked(usersApi.fetchUsers).mockResolvedValue([lead, maya]);
  vi.mocked(agentsApi.fetchAgents).mockResolvedValue([reviewBot]);
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("Group page", () => {
  it("lists each member with their role", async () => {
    signInAs(["groups.manage", "users.view", "agents.view_all"]);
    await mountPage();

    expect(roleCells()).toEqual(["Member", "AI agent"]);
  });

  it("shows the description and member count under the name", async () => {
    signInAs(["groups.manage"]);
    const host = await mountPage();

    expect(host.textContent).toContain("Payments service team · 2 members");
  });

  it("opens a member's page from the row menu", async () => {
    signInAs(["groups.manage", "users.view", "agents.view_all"]);
    await mountPage();

    await pick("Actions for maya@dopbase.com", "Open");
    expect(router.push).toHaveBeenCalledWith({
      name: "user",
      params: { userId: "usr_maya" },
    });
  });

  it("shows a dash for roles a viewer can't see", async () => {
    signInAs([]);
    await mountPage();

    expect(roleCells()).toEqual(["—", "—"]);
  });

  it("hides Add members and Rename from someone who can't manage groups", async () => {
    signInAs([]);
    await mountPage();

    expect(byTestId("member-row")).not.toBeNull();
    expect(byTestId("add-members")).toBeNull();
    expect(byTestId("rename-group")).toBeNull();
  });

  it("says when nobody is in the group", async () => {
    vi.mocked(accessApi.fetchGroup).mockResolvedValue(
      groupDetailFixture({ members: [] }),
    );
    signInAs(["groups.manage"]);
    const host = await mountPage();

    expect(host.textContent).toContain("Nobody is in Backend yet.");
  });

  it("takes a member out", async () => {
    vi.mocked(accessApi.removeGroupMember).mockResolvedValue(
      groupDetailFixture({ members: [] }),
    );
    signInAs(["groups.manage", "users.view"]);
    const host = await mountPage();

    await pick("Actions for maya@dopbase.com", "Remove from group");
    expect(accessApi.removeGroupMember).toHaveBeenCalledWith(
      "grp_backend",
      "usr_maya",
    );
    expect(host.textContent).toContain("Nobody is in Backend yet.");
  });

  it("names the member it couldn't take out", async () => {
    vi.mocked(accessApi.removeGroupMember).mockRejectedValue(
      new ApiError(500, { INTERNAL: "Nope." }),
    );
    signInAs(["groups.manage"]);
    const host = await mountPage();

    await pick("Actions for review-bot", "Remove from group");
    expect(host.textContent).toContain("Nope.");
  });

  it("opens Add members for this group", async () => {
    signInAs(["groups.manage", "users.view", "agents.manage"]);
    await mountPage();

    byTestId("add-members")!.click();
    await settle();

    expect(document.body.textContent).toContain("Add members to Backend");
  });

  it("saves a new name for this group from Rename", async () => {
    vi.mocked(accessApi.updateGroup).mockResolvedValue(
      groupDetailFixture({
        group: { ...detail.group, name: "Platform" },
      }),
    );
    signInAs(["groups.manage", "users.view", "agents.manage"]);
    const host = await mountPage();

    byTestId("rename-group")!.click();
    await settle();
    const name = document.querySelector<HTMLInputElement>(
      'input[name="groupName"]',
    )!;
    typeInto(name, "Platform");
    byTestId("group-dialog")!.dispatchEvent(new Event("submit"));
    await settle();
    expect(accessApi.updateGroup).toHaveBeenCalledWith("grp_backend", {
      name: "Platform",
      description: "Payments service team",
    });
    expect(host.textContent).toContain("Platform");
  });

  it("shows the Access tab, read-only to a viewer", async () => {
    route.name = "group-access";
    signInAs([]);
    const host = await mountPage();

    expect(byTestId("access-grants")).not.toBeNull();
    expect(host.textContent).toContain("Everyone in Backend gets this access");
    expect(byTestId("give-access")).toBeNull();
  });

  it("closes the delete confirm on Cancel without deleting", async () => {
    route.name = "group-danger";
    signInAs(["groups.manage"]);
    await mountPage();

    byTestId("delete-group")!.click();
    await settle();
    expect(confirmInput()).not.toBeNull();
    button("Cancel").click();
    await settle();
    expect(confirmInput()).toBeNull();
    expect(accessApi.deleteGroup).not.toHaveBeenCalled();
  });

  it("deletes the group from the Danger zone and goes back to the list", async () => {
    route.name = "group-danger";
    vi.mocked(accessApi.deleteGroup).mockResolvedValue(undefined);
    signInAs(["groups.manage"]);
    await mountPage();

    byTestId("delete-group")!.click();
    await settle();
    typeInto(confirmInput()!, "Backend");
    await settle();
    Array.from(document.querySelectorAll("button"))
      .filter((candidate) => candidate.textContent?.includes("Delete group"))
      .at(-1)!
      .click();
    await settle();
    expect(accessApi.deleteGroup).toHaveBeenCalledWith("grp_backend");
    expect(router.push).toHaveBeenCalledWith({ name: "groups" });
  });

  it("hides the Danger zone from someone who can't manage groups", async () => {
    route.name = "group-danger";
    signInAs([]);
    await mountPage();

    expect(byTestId("group-danger")).toBeNull();
  });

  it("says why the group didn't load and tries again", async () => {
    vi.mocked(accessApi.fetchGroup).mockRejectedValue(
      new ApiError(404, { GROUP_NOT_FOUND: "That group is gone." }),
    );
    signInAs(["groups.manage"]);
    const host = await mountPage();

    expect(host.textContent).toContain("That group is gone.");
    vi.mocked(accessApi.fetchGroup).mockResolvedValue(detail);
    button("Try again").click();
    await settle();
    expect(host.textContent).toContain("Backend");
  });
});
