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
  groupSummaryFixture,
  lead,
  maya,
  reviewBot,
  root,
  settle,
  signInAs,
} from "~/tests/people";

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("vue-router", () => ({
  useRouter: () => router,
  useRoute: () => ({ name: "groups", params: {} }),
}));
vi.mock("~/services/access.api", async (original) => ({
  ...(await original<typeof accessApi>()),
  fetchGroups: vi.fn(),
  deleteGroup: vi.fn(),
  createGroup: vi.fn(),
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

import GroupsPage from "./Groups.page.vue";

const backend = groupSummaryFixture({
  members: [
    { id: "usr_maya", email: "maya@dopbase.com" },
    { id: "usr_a", email: "a@dopbase.com" },
    { id: "usr_b", email: "b@dopbase.com" },
    { id: "usr_c", email: "c@dopbase.com" },
  ],
  memberCount: 4,
  grants: [grantFixture({ principalType: "group" })],
});
const contractors = groupSummaryFixture({
  id: "grp_contractors",
  name: "Contractors",
  description: "",
  createdBy: null,
});

let app: ReturnType<typeof createApp> | null = null;

async function mountPage(): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(GroupsPage) });
  app.component(
    "RouterLink",
    defineComponent({
      props: { to: { type: [Object, String], required: true } },
      setup(_, { slots, attrs }) {
        return () => h("a", { ...attrs, href: "#" }, slots.default?.());
      },
    }),
  );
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

const MEMBERS = 1;
const ACCESS = 2;
const CREATED_BY = 3;

function rowNames(): string[] {
  return Array.from(
    document.querySelectorAll('[data-testid="group-row"] td:first-child a'),
  ).map((link) => link.textContent!.trim());
}

function cell(row: number, column: number): HTMLElement {
  const rows = document.querySelectorAll('[data-testid="group-row"]');
  return rows[row]!.querySelectorAll<HTMLElement>("td")[column]!;
}

const nameInput = () =>
  document.querySelector<HTMLInputElement>('input[name="groupName"]')!;

function typeInto(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event("input"));
}

beforeEach(() => {
  vi.mocked(accessApi.fetchGroups).mockResolvedValue([backend, contractors]);
  vi.mocked(usersApi.fetchUsers).mockResolvedValue([root, lead, maya]);
  vi.mocked(agentsApi.fetchAgents).mockResolvedValue([reviewBot]);
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("Groups page", () => {
  it("shows the empty state instead of a list when there are no groups", async () => {
    vi.mocked(accessApi.fetchGroups).mockResolvedValue([]);
    signInAs(["groups.manage"]);
    const host = await mountPage();

    expect(host.querySelector("h3")).not.toBeNull();
    expect(byTestId("groups-table")).toBeNull();
    expect(byTestId("groups-cards")).toBeNull();
  });

  it("hides New group from someone who can't manage groups", async () => {
    signInAs([]);
    await mountPage();

    expect(byTestId("new-group")).toBeNull();
  });

  it("shows why the list didn't load", async () => {
    vi.mocked(accessApi.fetchGroups).mockRejectedValue(
      new ApiError(500, { INTERNAL: "Database is down." }),
    );
    signInAs(["groups.manage"]);
    const host = await mountPage();

    expect(host.textContent).toContain("Database is down.");
  });

  it("lists a row per group", async () => {
    signInAs(["groups.manage"]);
    await mountPage();

    expect(rowNames()).toEqual(["Backend", "Contractors"]);
  });

  it("counts the members past the avatars", async () => {
    signInAs(["groups.manage"]);
    await mountPage();

    expect(cell(0, MEMBERS).textContent).toContain("+1");
    expect(cell(1, MEMBERS).textContent).not.toContain("+");
  });

  it("says when a group has no access yet", async () => {
    signInAs(["groups.manage"]);
    await mountPage();

    expect(cell(0, ACCESS).textContent?.trim()).toBe("payments");
    expect(cell(1, ACCESS).textContent?.trim()).toBe("No access yet");
  });

  it("shows who made each group", async () => {
    signInAs(["groups.manage"]);
    await mountPage();

    expect(cell(0, CREATED_BY).textContent?.trim()).toBe("lead@dopbase.com");
    expect(cell(1, CREATED_BY).textContent?.trim()).toBe("Unknown");
  });

  it("lists the groups as cards on phones", async () => {
    signInAs(["groups.manage"]);
    await mountPage();

    const cards = byTestId("groups-cards")!.querySelectorAll("li");
    expect(cards).toHaveLength(2);
    expect(cards[1]!.textContent).toContain("Contractors");
  });

  it("keeps only the groups that match the filter", async () => {
    signInAs(["groups.manage"]);
    const host = await mountPage();

    const search = host.querySelector<HTMLInputElement>(
      'input[type="search"]',
    )!;
    typeInto(search, "contract");
    await settle();
    expect(rowNames()).toEqual(["Contractors"]);
    expect(byTestId("groups-cards")!.querySelectorAll("li")).toHaveLength(1);
  });

  it("hides the row menu from someone who can't manage groups", async () => {
    signInAs(["users.view"]);
    await mountPage();

    expect(rowNames()).toEqual(["Backend", "Contractors"]);
    expect(
      document.querySelector('button[aria-label="Actions for Backend"]'),
    ).toBeNull();
  });

  it("creates a group and opens it", async () => {
    vi.mocked(accessApi.createGroup).mockResolvedValue(groupDetailFixture());
    signInAs(["groups.manage"]);
    await mountPage();

    byTestId("new-group")!.click();
    await settle();
    expect(byTestId("group-dialog")).not.toBeNull();
    typeInto(nameInput(), "Backend");
    byTestId("group-dialog")!.dispatchEvent(new Event("submit"));
    await settle();

    expect(accessApi.createGroup).toHaveBeenCalledWith("Backend", "");
    expect(router.push).toHaveBeenCalledWith({
      name: "group",
      params: { groupId: "grp_backend" },
    });
  });

  it("opens Rename for the row's group", async () => {
    signInAs(["groups.manage"]);
    await mountPage();

    await pick("Actions for Backend", "Rename");
    expect(nameInput().value).toBe("Backend");
  });

  it("opens Add members for the row's group", async () => {
    signInAs(["groups.manage", "users.view", "agents.view_all"]);
    await mountPage();

    await pick("Actions for Contractors", "Add members");
    expect(document.body.textContent).toContain("Add members to Contractors");
  });

  it("opens the Give access page for the row's group", async () => {
    signInAs(["groups.manage"]);
    await mountPage();

    await pick("Actions for Backend", "Give access");
    expect(router.push).toHaveBeenCalledWith({
      name: "group-access-give",
      params: { groupId: "grp_backend" },
    });
  });

  it("deletes the row's group once its name is typed", async () => {
    vi.mocked(accessApi.deleteGroup).mockResolvedValue(undefined);
    signInAs(["groups.manage"]);
    await mountPage();

    await pick("Actions for Contractors", "Delete group");
    const confirm = document.querySelector<HTMLInputElement>(
      'input[placeholder="Contractors"]',
    );
    expect(confirm).not.toBeNull();
    typeInto(confirm!, "Contractors");
    await settle();
    Array.from(document.querySelectorAll("button"))
      .filter((candidate) => candidate.textContent?.includes("Delete group"))
      .at(-1)!
      .click();
    await settle();
    expect(accessApi.deleteGroup).toHaveBeenCalledWith("grp_contractors");
  });

  it("closes the delete confirm on cancel", async () => {
    signInAs(["groups.manage"]);
    await mountPage();

    await pick("Actions for Backend", "Delete group");
    expect(document.body.textContent).toContain("Delete Backend?");
    button("Cancel").click();
    await settle();
    expect(document.body.textContent).not.toContain("Delete Backend?");
  });
});
