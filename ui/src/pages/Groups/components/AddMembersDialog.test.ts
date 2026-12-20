import { createApp, h } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installQueryLayer } from "~/tests/pinia";
import * as accessApi from "~/services/access.api";
import type { User } from "~/services/users.api";
import type { Agent } from "~/services/agents.api";
import { ApiError } from "~/services/http.client";
import {
  groupDetailFixture,
  maya,
  reader,
  reviewBot,
  root,
  settle,
  signInAs,
} from "~/tests/people";
import AddMembersDialog from "./AddMembersDialog.vue";
import type { MembersTarget } from "./AddMembersDialog.controller";

vi.mock("~/services/access.api", async (original) => ({
  ...(await original<typeof accessApi>()),
  addGroupMember: vi.fn(),
}));

let app: ReturnType<typeof createApp> | null = null;

const target: MembersTarget = {
  id: "grp_backend",
  name: "Backend",
  memberIds: [],
};

function mountDialog(
  people: User[],
  agents: Agent[] = [],
  onSaved = vi.fn(),
  onClose = vi.fn(),
) {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({
    render: () =>
      h(AddMembersDialog, {
        open: true,
        target,
        people,
        agents,
        onSaved,
        onClose,
      }),
  });
  installQueryLayer(app);
  app.mount(host);
  return { onSaved, onClose };
}

const submit = () =>
  document.querySelector<HTMLButtonElement>(
    '[data-testid="add-members-submit"]',
  )!;

function check(index: number): void {
  const box = document.querySelectorAll<HTMLInputElement>(
    'input[type="checkbox"]',
  )[index]!;
  box.checked = true;
  box.dispatchEvent(new Event("change"));
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("AddMembersDialog", () => {
  it("says when everyone is already in the group", () => {
    signInAs(["groups.manage"]);
    mountDialog([root]);

    expect(document.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
    expect(document.body.textContent).toContain(
      "Everyone who can join is already in this group.",
    );
  });

  it("closes on Cancel", () => {
    signInAs(["groups.manage"]);
    const { onClose } = mountDialog([maya]);

    Array.from(document.querySelectorAll("button"))
      .find((button) => button.textContent?.trim() === "Cancel")!
      .click();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("says when nobody matches the filter", async () => {
    signInAs(["groups.manage"]);
    mountDialog([maya, reader]);

    const search = document.querySelector<HTMLInputElement>(
      'input[type="search"]',
    )!;
    search.value = "zzz";
    search.dispatchEvent(new Event("input"));
    await settle();

    expect(document.body.textContent).toContain("Nobody matches that filter.");
  });

  it("adds the people and agents picked to the group", async () => {
    vi.mocked(accessApi.addGroupMember).mockResolvedValue(groupDetailFixture());
    signInAs(["groups.manage", "agents.manage"]);
    const { onSaved } = mountDialog([maya, reader], [reviewBot]);

    check(0);
    check(2);
    await settle();
    submit().click();
    await settle();

    expect(vi.mocked(accessApi.addGroupMember).mock.calls).toEqual([
      ["grp_backend", "usr_maya"],
      ["grp_backend", "usr_bot"],
    ]);
    expect(onSaved).toHaveBeenCalled();
  });

  it("shows why adding failed", async () => {
    vi.mocked(accessApi.addGroupMember).mockRejectedValue(
      new ApiError(403, { FORBIDDEN: "Not allowed." }),
    );
    signInAs(["groups.manage"]);
    const { onSaved } = mountDialog([maya]);

    check(0);
    await settle();
    expect(submit().textContent).toContain("Add 1 member");
    submit().click();
    await settle();
    expect(document.body.textContent).toContain("Not allowed.");
    expect(onSaved).not.toHaveBeenCalled();
  });
});
