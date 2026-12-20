import { beforeEach, describe, expect, it, vi } from "vitest";
import { freshPinia } from "~/tests/pinia";
import {
  memberLabel,
  toGroupRow,
  useGroupsController,
} from "./Groups.controller";
import * as accessApi from "~/services/access.api";
import * as usersApi from "~/services/users.api";
import * as agentsApi from "~/services/agents.api";
import { ApiError } from "~/services/http.client";
import { mountController } from "~/tests/mount-controller";
import {
  grantFixture,
  groupDetailFixture,
  groupSummaryFixture,
  lead,
  maya,
  reader,
  reviewBot,
  root,
  settle,
  signInAs,
} from "~/tests/people";

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("vue-router", () => ({ useRouter: () => router }));

vi.mock("~/services/access.api", async (original) => ({
  ...(await original<typeof accessApi>()),
  fetchGroups: vi.fn(),
  deleteGroup: vi.fn(),
}));
vi.mock("~/services/users.api");
vi.mock("~/services/agents.api");

const backend = groupSummaryFixture({
  members: [
    { id: "usr_maya", email: "maya@dopbase.com" },
    { id: "usr_reader", email: "reader@dopbase.com" },
    { id: "usr_sam", email: "sam@dopbase.com" },
    { id: "usr_kai", email: "kai@dopbase.com" },
  ],
  memberCount: 4,
  grants: [
    grantFixture({ principalType: "group", principalId: "grp_backend" }),
  ],
});
const contractors = groupSummaryFixture({
  id: "grp_contractors",
  name: "Contractors",
  description: "",
  createdBy: null,
});

beforeEach(() => {
  freshPinia();
  vi.clearAllMocks();
  vi.mocked(accessApi.fetchGroups).mockResolvedValue([backend, contractors]);
  vi.mocked(usersApi.fetchUsers).mockResolvedValue([root, lead, maya, reader]);
  vi.mocked(agentsApi.fetchAgents).mockResolvedValue([reviewBot]);
});

describe("group rows", () => {
  it("previews the first three members", () => {
    expect(toGroupRow(backend).preview.map((member) => member.email)).toEqual([
      "maya@dopbase.com",
      "reader@dopbase.com",
      "sam@dopbase.com",
    ]);
  });

  it("counts the members past the preview", () => {
    expect(toGroupRow(backend).more).toBe(1);
  });

  it("counts nobody past the preview of an empty group", () => {
    expect(toGroupRow(contractors).more).toBe(0);
  });

  it("labels a row by its member count", () => {
    expect(toGroupRow(backend).memberLabel).toBe("4 members");
  });

  it("labels an empty group No members", () => {
    expect(toGroupRow(contractors).memberLabel).toBe("No members");
  });

  it("lists where each grant reaches", () => {
    expect(toGroupRow(backend).reach).toEqual(["payments"]);
  });

  it("names who made the group", () => {
    expect(toGroupRow(backend).createdBy).toBe("lead@dopbase.com");
  });

  it("says Unknown when the account that made the group is gone", () => {
    expect(toGroupRow(contractors).createdBy).toBe("Unknown");
  });

  it("calls an all-projects grant what it is", () => {
    const row = toGroupRow(
      groupSummaryFixture({
        grants: [grantFixture({ scopeType: "all", scopeLabel: "" })],
      }),
    );
    expect(row.reach).toEqual(["All projects"]);
  });

  it("says one member, not one members", () => {
    expect(memberLabel(1)).toBe("1 member");
  });
});

describe("useGroupsController", () => {
  it("lists a row per group", async () => {
    signInAs(["groups.manage"]);
    const { controller } = mountController(useGroupsController);
    await controller.load();
    expect(controller.rows.value.map((row) => row.group.id)).toEqual([
      "grp_backend",
      "grp_contractors",
    ]);
  });

  it("asks for people and AI agents with users.view and agents.view_all", async () => {
    signInAs(["users.view", "agents.view_all", "groups.manage"]);
    const { controller } = mountController(useGroupsController);
    await controller.load();
    expect(controller.people.value.map((person) => person.id)).toEqual([
      "usr_root",
      "usr_lead",
      "usr_maya",
      "usr_reader",
    ]);
    expect(controller.agents.value.map((agent) => agent.id)).toEqual([
      "usr_bot",
    ]);
  });

  it("doesn't ask for AI agents with users.view alone, which shows none", async () => {
    signInAs(["users.view", "groups.manage"]);
    const { controller } = mountController(useGroupsController);
    await controller.load();
    expect(usersApi.fetchUsers).toHaveBeenCalled();
    expect(agentsApi.fetchAgents).not.toHaveBeenCalled();
    expect(controller.agents.value).toEqual([]);
  });

  it("doesn't ask for people without users.view", async () => {
    signInAs(["groups.manage"]);
    const { controller } = mountController(useGroupsController);
    await controller.load();
    expect(usersApi.fetchUsers).not.toHaveBeenCalled();
    expect(agentsApi.fetchAgents).not.toHaveBeenCalled();
    expect(controller.people.value).toEqual([]);
  });

  it("lets someone with groups.manage manage groups", () => {
    signInAs(["groups.manage"]);
    const { controller } = mountController(useGroupsController);
    expect(controller.canManage.value).toBe(true);
  });

  it("doesn't let someone without groups.manage manage groups", () => {
    signInAs(["users.view"]);
    const { controller } = mountController(useGroupsController);
    expect(controller.canManage.value).toBe(false);
  });

  it("filters by name or description", async () => {
    signInAs(["groups.manage"]);
    const { controller } = mountController(useGroupsController);
    await controller.load();
    controller.filter.value = "service team";
    expect(controller.visibleRows.value.map((row) => row.group.id)).toEqual([
      "grp_backend",
    ]);
    controller.filter.value = "CONTRACT";
    expect(controller.visibleRows.value.map((row) => row.group.id)).toEqual([
      "grp_contractors",
    ]);
  });

  it("keeps the last list and says so when a reload fails", async () => {
    signInAs(["groups.manage"]);
    const { controller } = mountController(useGroupsController);
    await controller.load();
    vi.mocked(accessApi.fetchGroups).mockRejectedValueOnce(
      new ApiError(500, { INTERNAL: "Something broke." }),
    );
    await controller.load();
    expect(controller.groups.value).toHaveLength(2);
    expect(controller.loadError.value).toBe("Something broke.");
  });

  it("opens a new group's page once it's created", async () => {
    signInAs(["groups.manage"]);
    const { controller } = mountController(useGroupsController);
    controller.openNew();
    expect(controller.dialogOpen.value).toBe(true);
    expect(controller.editing.value).toBeNull();
    await controller.saved(groupDetailFixture());
    expect(controller.dialogOpen.value).toBe(false);
    expect(router.push).toHaveBeenCalledWith({
      name: "group",
      params: { groupId: "grp_backend" },
    });
  });

  it("stays on the list after a rename and reloads it", async () => {
    signInAs(["groups.manage"]);
    const { controller } = mountController(useGroupsController);
    await settle();
    vi.mocked(accessApi.fetchGroups).mockClear();
    controller.openRename(backend);
    expect(controller.editing.value).toStrictEqual(backend);
    await controller.saved(groupDetailFixture());
    expect(router.push).not.toHaveBeenCalled();
    expect(accessApi.fetchGroups).toHaveBeenCalledTimes(1);
  });

  it("adds members to the group the row belongs to, skipping current ones", () => {
    signInAs(["groups.manage"]);
    const { controller } = mountController(useGroupsController);
    controller.openMembers(backend);
    expect(controller.membersTarget.value).toEqual({
      id: "grp_backend",
      name: "Backend",
      memberIds: ["usr_maya", "usr_reader", "usr_sam", "usr_kai"],
    });
  });

  it("closes Add members and reloads the list once members are added", async () => {
    signInAs(["groups.manage"]);
    const { controller } = mountController(useGroupsController);
    await settle();
    vi.mocked(accessApi.fetchGroups).mockClear();
    controller.openMembers(backend);
    await controller.membersAdded();
    expect(controller.membersTarget.value).toBeNull();
    expect(accessApi.fetchGroups).toHaveBeenCalledTimes(1);
  });

  it("opens the Give access page for the group", () => {
    signInAs(["groups.manage"]);
    const { controller } = mountController(useGroupsController);
    controller.giveAccess(backend);
    expect(router.push).toHaveBeenCalledWith({
      name: "group-access-give",
      params: { groupId: "grp_backend" },
    });
  });

  it("deletes a group after the typed confirmation", async () => {
    signInAs(["groups.manage"]);
    vi.mocked(accessApi.deleteGroup).mockResolvedValueOnce();
    const { controller } = mountController(useGroupsController);
    controller.askDelete(contractors);
    await controller.confirmDelete();
    expect(accessApi.deleteGroup).toHaveBeenCalledWith("grp_contractors");
    expect(controller.deleting.value).toBeNull();
    expect(controller.deleteBusy.value).toBe(false);
  });

  it("keeps the dialog open with the reason when delete fails", async () => {
    signInAs(["groups.manage"]);
    vi.mocked(accessApi.deleteGroup).mockRejectedValueOnce(
      new ApiError(404, { GROUP_NOT_FOUND: "That group is gone." }),
    );
    const { controller } = mountController(useGroupsController);
    controller.askDelete(contractors);
    await controller.confirmDelete();
    expect(controller.deleting.value).toStrictEqual(contractors);
    expect(controller.deleteError.value).toBe("That group is gone.");
  });

  it("won't close the delete dialog while it's working", async () => {
    signInAs(["groups.manage"]);
    let finish!: () => void;
    vi.mocked(accessApi.deleteGroup).mockReturnValueOnce(
      new Promise((resolve) => (finish = resolve)),
    );
    const { controller } = mountController(useGroupsController);
    controller.askDelete(contractors);
    const pending = controller.confirmDelete();
    controller.cancelDelete();
    expect(controller.deleting.value).toStrictEqual(contractors);
    finish();
    await pending;
    expect(controller.deleting.value).toBeNull();
  });

  it("does nothing on confirm with no group picked", async () => {
    signInAs(["groups.manage"]);
    const { controller } = mountController(useGroupsController);
    await controller.confirmDelete();
    expect(accessApi.deleteGroup).not.toHaveBeenCalled();
    expect(controller.deleteError.value).toBeNull();
  });

  it("says nothing and keeps the dialog when sign-in is cancelled", async () => {
    signInAs(["groups.manage"]);
    const { controller } = mountController(useGroupsController);
    vi.mocked(accessApi.deleteGroup).mockRejectedValueOnce(
      new DOMException("cancelled", "AbortError"),
    );
    controller.askDelete(contractors);
    await controller.confirmDelete();
    expect(controller.deleteError.value).toBeNull();
    expect(controller.deleting.value).toStrictEqual(contractors);
  });

  it("shows the groups once a failed load is tried again", async () => {
    signInAs(["groups.manage"]);
    vi.mocked(accessApi.fetchGroups).mockRejectedValueOnce(
      new ApiError(500, { INTERNAL: "Something broke." }),
    );
    const { controller } = mountController(useGroupsController);
    await settle();
    expect(controller.loadError.value).toBe("Something broke.");
    await controller.load();
    expect(controller.loadError.value).toBeNull();
    expect(controller.groups.value?.map((group) => group.id)).toEqual([
      "grp_backend",
      "grp_contractors",
    ]);
  });
});
