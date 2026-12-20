import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { freshPinia } from "~/tests/pinia";
import { nextTick } from "vue";
import { useUserController } from "./User.controller";
import * as usersApi from "~/services/users.api";
import * as agentsApi from "~/services/agents.api";
import * as rolesApi from "~/services/roles.api";
import * as accessApi from "~/services/access.api";
import * as authApi from "~/services/auth.api";
import * as tokensApi from "~/services/personal-tokens.api";
import * as auditApi from "~/services/audit.api";
import * as projectsApi from "~/services/projects.api";
import * as environmentsApi from "~/services/environments.api";
import { ApiError } from "~/services/http.client";
import { formatDate, formatDateTime } from "~/utils/format";
import { mountController } from "~/tests/mount-controller";
import { useAuthStore } from "~/stores/auth.store";
import {
  accessFixture,
  groupDetailFixture,
  groupSummaryFixture,
  lead,
  maya,
  memberRole,
  reviewBot,
  root,
  settle,
  signInAs,
  tokenFixture,
  userFixture,
} from "~/tests/people";

const { route, push, replace } = await vi.hoisted(async () => {
  const { reactive } = await import("vue");
  return {
    route: reactive({
      name: "user" as string,
      params: { userId: "usr_maya" } as Record<string, string>,
      query: {} as Record<string, string>,
    }),
    push: vi.fn(),
    replace: vi.fn(),
  };
});

vi.mock("vue-router", () => ({
  useRoute: () => route,
  useRouter: () => ({ push, replace }),
}));
vi.mock("~/services/users.api");
vi.mock("~/services/agents.api");
vi.mock("~/services/roles.api");
vi.mock("~/services/auth.api");
vi.mock("~/services/personal-tokens.api");
vi.mock("~/services/audit.api");
vi.mock("~/services/projects.api");
vi.mock("~/services/environments.api");
vi.mock("~/services/access.api", async (original) => ({
  ...(await original<typeof accessApi>()),
  fetchUserAccess: vi.fn(),
  fetchGroups: vi.fn(),
  addGroupMember: vi.fn(),
  removeGroupMember: vi.fn(),
}));

const backend = groupSummaryFixture();
const frontend = groupSummaryFixture({ id: "grp_frontend", name: "Frontend" });
const oncall = groupSummaryFixture({ id: "grp_oncall", name: "On-call" });

const MANAGER: accessApi.Capability[] = [
  "users.view",
  "users.manage",
  "groups.manage",
];

beforeEach(() => {
  freshPinia();
  vi.clearAllMocks();
  route.name = "user";
  route.params = { userId: "usr_maya" };
  vi.mocked(usersApi.fetchUser).mockImplementation(async (id) =>
    id === "usr_maya" ? maya : userFixture({ id, email: `${id}@dopbase.com` }),
  );
  vi.mocked(agentsApi.fetchAgent).mockRejectedValue(
    new ApiError(404, { AGENT_NOT_FOUND: "No agent with that id." }),
  );
  vi.mocked(accessApi.fetchUserAccess).mockResolvedValue(accessFixture());
  vi.mocked(accessApi.fetchGroups).mockResolvedValue([backend, frontend]);
  vi.mocked(accessApi.addGroupMember).mockResolvedValue(groupDetailFixture());
  vi.mocked(accessApi.removeGroupMember).mockResolvedValue(
    groupDetailFixture(),
  );
  vi.mocked(rolesApi.fetchRoles).mockResolvedValue([memberRole]);
  vi.mocked(authApi.fetchAuthMethods).mockResolvedValue({
    password: true,
    passwordForm: true,
    sso: null,
    cliBrowser: true,
  });
  vi.mocked(tokensApi.listPersonalTokens).mockResolvedValue([]);
  vi.mocked(tokensApi.revokePersonalToken).mockResolvedValue(
    tokenFixture({ revokedAt: "2026-10-31T00:00:00Z" }),
  );
  vi.mocked(usersApi.disableUser).mockResolvedValue(maya);
  vi.mocked(usersApi.deleteUser).mockResolvedValue();
});

async function open(
  capabilities: accessApi.Capability[] = MANAGER,
  adminId = "usr_lead",
) {
  signInAs(capabilities, { adminId });
  const { controller } = mountController(useUserController);
  await settle();
  return controller;
}

describe("useUserController", () => {
  describe("loading", () => {
    it("asks for the account and its access by the id in the address", async () => {
      await open();
      expect(usersApi.fetchUser).toHaveBeenCalledWith(
        "usr_maya",
        expect.any(AbortSignal),
      );
      expect(accessApi.fetchUserAccess).toHaveBeenCalledWith(
        "usr_maya",
        expect.any(AbortSignal),
      );
    });

    it("finds the account's role in the role list", async () => {
      const c = await open();
      expect(c.role.value).toStrictEqual(memberRole);
    });

    it("knows when single sign-on is on", async () => {
      vi.mocked(authApi.fetchAuthMethods).mockResolvedValue({
        password: true,
        passwordForm: true,
        sso: { name: "Okta" },
        cliBrowser: true,
      });
      const c = await open();
      expect(c.ssoEnabled.value).toBe(true);
    });

    it("dates the account from when it was created", async () => {
      vi.mocked(usersApi.fetchUser).mockResolvedValue(
        userFixture({
          createdAt: "2026-03-14T12:00:00Z",
          updatedAt: "2026-10-01T12:00:00Z",
        }),
      );
      const c = await open();
      expect(c.created.value).toBe(formatDate("2026-03-14T12:00:00Z"));
    });

    it("sends an AI agent's old link to its own page", async () => {
      route.params = { userId: "usr_bot" };
      vi.mocked(usersApi.fetchUser).mockRejectedValue(
        new ApiError(404, { USER_NOT_FOUND: "No account with that id." }),
      );
      vi.mocked(agentsApi.fetchAgent).mockResolvedValue(reviewBot);
      const c = await open();
      await settle();

      expect(replace).toHaveBeenCalledWith({
        name: "agent",
        params: { agentId: "usr_bot" },
      });
      expect(c.user.value).toBeNull();
    });

    it("sends an AI agent's tokens link to the agent's Tokens tab", async () => {
      route.name = "user-tokens";
      route.params = { userId: "usr_bot" };
      vi.mocked(usersApi.fetchUser).mockRejectedValue(
        new ApiError(404, { USER_NOT_FOUND: "No account with that id." }),
      );
      vi.mocked(agentsApi.fetchAgent).mockResolvedValue(reviewBot);
      await open();
      await settle();

      expect(replace).toHaveBeenCalledWith({
        name: "agent-tokens",
        params: { agentId: "usr_bot" },
      });
      expect(tokensApi.listPersonalTokens).not.toHaveBeenCalled();
    });

    it("shows the server's reason when the account can't load", async () => {
      vi.mocked(usersApi.fetchUser).mockRejectedValue(
        new ApiError(404, { USER_NOT_FOUND: "No account with that id." }),
      );
      const c = await open();
      expect(c.loadError.value).toBe("No account with that id.");
      expect(c.user.value).toBeNull();
    });

    it("loads the next account when the address changes", async () => {
      const c = await open();
      expect(c.user.value?.id).toBe("usr_maya");

      route.params = { userId: "usr_sam" };
      await nextTick();
      expect(c.user.value).toBeNull();
      await settle();

      expect(usersApi.fetchUser).toHaveBeenLastCalledWith(
        "usr_sam",
        expect.any(AbortSignal),
      );
      expect(c.user.value?.id).toBe("usr_sam");
    });

    it("ignores a slow answer for the account you already left", async () => {
      let answerMaya!: (user: usersApi.User) => void;
      vi.mocked(usersApi.fetchUser).mockImplementation((id) =>
        id === "usr_maya"
          ? new Promise((resolve) => (answerMaya = resolve))
          : Promise.resolve(userFixture({ id, email: "sam@dopbase.com" })),
      );
      const c = await open();

      route.params = { userId: "usr_sam" };
      await settle();
      answerMaya(maya);
      await settle();

      expect(c.user.value?.id).toBe("usr_sam");
    });
  });

  describe("before an account loads", () => {
    it("shows nothing while the account is still loading", async () => {
      vi.mocked(usersApi.fetchUser).mockReturnValue(new Promise(() => {}));
      const c = await open();

      expect(c.user.value).toBeNull();
      expect(c.role.value).toBeNull();
      expect(c.subtitle.value).toBe("");
      expect(c.accessSummary.value).toBe("");
      expect(c.principal.value.label).toBe("");
      expect(c.created.value).toBe("");
    });

    it("stays put when an AI agent resolves after the page moved on", async () => {
      vi.mocked(usersApi.fetchUser).mockImplementation(async (id) => {
        if (id === "usr_bot")
          throw new ApiError(404, { USER_NOT_FOUND: "No account." });
        return maya;
      });
      let finishAgent!: () => void;
      vi.mocked(agentsApi.fetchAgent).mockImplementation(
        () =>
          new Promise((resolve) => (finishAgent = () => resolve(reviewBot))),
      );
      route.params = { userId: "usr_bot" };
      const c = await open();
      await settle();

      route.params = { userId: "usr_maya" };
      await settle();
      finishAgent();
      await settle();

      expect(replace).not.toHaveBeenCalled();
      expect(c.user.value?.id).toBe("usr_maya");
    });
  });

  describe("with a people limit", () => {
    /** A disabled person, with `active` other people holding spots. */
    async function openDisabled(active: number) {
      const person = userFixture({ status: "disabled" });
      vi.mocked(usersApi.fetchUser).mockResolvedValue(person);
      vi.mocked(usersApi.fetchUsers).mockResolvedValue([
        root,
        person,
        ...Array.from({ length: active }, (_, index) =>
          userFixture({ id: `usr_p${index}`, email: `p${index}@dopbase.com` }),
        ),
      ]);
      signInAs(MANAGER, { adminId: "usr_lead" });
      useAuthStore().session!.maxUsers = 2;
      const { controller } = mountController(useUserController);
      await settle();
      return controller;
    }

    it("won't turn a person back on while every spot is taken", async () => {
      const c = await openDisabled(2);
      expect(c.enableBlocked.value).toBe(true);
    });

    it("turns them back on while there's room", async () => {
      const c = await openDisabled(1);
      expect(c.enableBlocked.value).toBe(false);
    });
  });

  describe("header", () => {
    it("sums up role, sign-in and that they never signed in", async () => {
      const c = await open();
      expect(c.subtitle.value).toBe("Member · password · never signed in");
    });

    it("says when they last signed in", async () => {
      vi.mocked(usersApi.fetchUser).mockResolvedValue(
        userFixture({
          lastSignInAt: new Date(Date.now() - 3 * 3600 * 1000).toISOString(),
        }),
      );
      const c = await open();
      expect(c.subtitle.value).toBe("Member · password · last sign-in 3h ago");
    });

    it("names single sign-on, and the fixed role when the account names none", async () => {
      vi.mocked(usersApi.fetchUser).mockResolvedValue(
        userFixture({
          hasPassword: false,
          ssoLinked: true,
          roleName: undefined,
        }),
      );
      const c = await open();
      expect(c.subtitle.value).toBe("member · sso · never signed in");
    });

    it("says an account with no way to sign in is not set up yet", async () => {
      vi.mocked(usersApi.fetchUser).mockResolvedValue(
        userFixture({ hasPassword: false }),
      );
      const c = await open();
      expect(c.subtitle.value).toBe("Member · not set up · never signed in");
    });
  });

  describe("tabs", () => {
    it("picks the tab from the route", async () => {
      const c = await open();
      const expected = {
        user: "overview",
        "user-access": "access",
        "user-groups": "groups",
        "user-tokens": "tokens",
        "user-danger": "danger",
        "something-else": "overview",
      } as const;
      for (const [name, tab] of Object.entries(expected)) {
        route.name = name;
        expect(c.activeTab.value).toBe(tab);
      }
    });

    it("links every tab to this account", async () => {
      const c = await open();
      expect(c.tabs.value.map((tab) => [tab.key, tab.to])).toEqual([
        ["overview", { name: "user", params: { userId: "usr_maya" } }],
        ["access", { name: "user-access", params: { userId: "usr_maya" } }],
        ["groups", { name: "user-groups", params: { userId: "usr_maya" } }],
        ["tokens", { name: "user-tokens", params: { userId: "usr_maya" } }],
        ["danger", { name: "user-danger", params: { userId: "usr_maya" } }],
      ]);
    });

    it("hides the Danger zone from someone who can't manage users", async () => {
      const c = await open(["users.view"]);
      expect(c.canManage.value).toBe(false);
      expect(c.tabs.value.map((tab) => tab.key)).not.toContain("danger");
    });

    it("gives root's page no tabs at all", async () => {
      route.params = { userId: "usr_root" };
      vi.mocked(usersApi.fetchUser).mockResolvedValue(root);
      const c = await open();
      expect(c.isRoot.value).toBe(true);
      expect(c.canManage.value).toBe(false);
      expect(c.tabs.value).toEqual([]);
      expect(c.activeTab.value).toBe("overview");
    });

    it("hides the Danger zone on your own page", async () => {
      route.params = { userId: "usr_lead" };
      vi.mocked(usersApi.fetchUser).mockResolvedValue(lead);
      const c = await open();
      expect(c.isYou.value).toBe(true);
      expect(c.canManage.value).toBe(false);
      expect(c.tabs.value.map((tab) => tab.key)).not.toContain("danger");
    });
  });

  describe("access", () => {
    it("says access comes only from direct grants when they're in no group", async () => {
      const c = await open();
      expect(c.accessSummary.value).toBe(
        "Their role allows up to Project manager. Access comes from direct grants.",
      );
    });

    it("names the one group access also comes from", async () => {
      vi.mocked(accessApi.fetchUserAccess).mockResolvedValue(
        accessFixture({
          maxLevel: "read",
          groups: [{ id: "grp_backend", name: "Backend" }],
        }),
      );
      const c = await open();
      expect(c.accessSummary.value).toBe(
        "Their role allows up to Read. Access comes from direct grants and from the Backend group.",
      );
    });

    it("lists several groups in a sentence", async () => {
      vi.mocked(accessApi.fetchUserAccess).mockResolvedValue(
        accessFixture({
          groups: [backend, frontend, oncall].map(({ id, name }) => ({
            id,
            name,
          })),
        }),
      );
      const c = await open();
      expect(c.accessSummary.value).toContain(
        "from the Backend, Frontend and On-call groups.",
      );
    });

    it("describes the account to the grants panel", async () => {
      const c = await open();
      expect(c.principal.value).toEqual({
        type: "user",
        id: "usr_maya",
        label: "maya@dopbase.com",
        maxLevel: "project_manager",
      });
    });

    it("clears the reload error once their access reloads", async () => {
      const c = await open();
      vi.mocked(accessApi.fetchUserAccess).mockRejectedValueOnce(new Error(""));
      await c.reloadAccess();
      await c.reloadAccess();
      expect(c.loadError.value).toBeNull();
    });

    it("clears the reload error when trying again works", async () => {
      const c = await open();
      vi.mocked(accessApi.fetchUserAccess).mockRejectedValueOnce(new Error(""));
      await c.reloadAccess();
      await c.load();
      expect(c.loadError.value).toBeNull();
    });

    it("keeps the reload error when trying again fails too", async () => {
      const c = await open();
      vi.mocked(accessApi.fetchUserAccess).mockRejectedValue(new Error(""));
      await c.reloadAccess();
      await c.load();
      expect(c.loadError.value).toBe("Could not reload their access.");
    });

    it("doesn't carry a reload error to the next account", async () => {
      const c = await open();
      vi.mocked(accessApi.fetchUserAccess).mockRejectedValueOnce(new Error(""));
      await c.reloadAccess();
      route.params = { userId: "usr_sam" };
      await settle();
      expect(c.loadError.value).toBeNull();
    });

    it("says so when their access can't reload", async () => {
      const c = await open();
      vi.mocked(accessApi.fetchUserAccess).mockRejectedValue(new Error(""));
      await c.reloadAccess();
      expect(c.loadError.value).toBe("Could not reload their access.");
    });
  });

  describe("groups", () => {
    it("doesn't fetch groups until the Groups tab opens", async () => {
      const c = await open();
      expect(accessApi.fetchGroups).not.toHaveBeenCalled();

      route.name = "user-groups";
      await settle();
      expect(accessApi.fetchGroups).toHaveBeenCalledTimes(1);

      route.name = "user";
      await settle();
      route.name = "user-groups";
      await settle();
      expect(accessApi.fetchGroups).toHaveBeenCalledTimes(1);
      expect(c.canManageGroups.value).toBe(true);
    });

    it("offers only the groups they aren't in yet", async () => {
      route.name = "user-groups";
      vi.mocked(accessApi.fetchUserAccess).mockResolvedValue(
        accessFixture({ groups: [{ id: "grp_backend", name: "Backend" }] }),
      );
      const c = await open();
      expect(c.joinable.value.map((group) => group.id)).toEqual([
        "grp_frontend",
      ]);
    });

    it("doesn't offer groups without groups.manage", async () => {
      route.name = "user-groups";
      const c = await open(["users.view", "users.manage"]);
      expect(c.canManageGroups.value).toBe(false);
      expect(accessApi.fetchGroups).not.toHaveBeenCalled();
      expect(c.joinable.value).toEqual([]);
    });

    it("never puts root in a group", async () => {
      route.name = "user-groups";
      route.params = { userId: "usr_root" };
      vi.mocked(usersApi.fetchUser).mockResolvedValue(root);
      const c = await open();
      expect(c.canManageGroups.value).toBe(false);
      expect(accessApi.fetchGroups).not.toHaveBeenCalled();
    });

    it("says so when the group list can't load", async () => {
      route.name = "user-groups";
      vi.mocked(accessApi.fetchGroups).mockRejectedValue(new Error("down"));
      const c = await open();
      expect(c.groupsError.value).toBe("Could not load groups.");
    });

    it("adds them to a group and shows their new access", async () => {
      const c = await open();
      vi.mocked(accessApi.fetchUserAccess).mockResolvedValue(
        accessFixture({ groups: [{ id: "grp_frontend", name: "Frontend" }] }),
      );

      await c.joinGroup("grp_frontend");

      expect(accessApi.addGroupMember).toHaveBeenCalledWith(
        "grp_frontend",
        "usr_maya",
      );
      expect(c.access.value?.groups).toEqual([
        { id: "grp_frontend", name: "Frontend" },
      ]);
      expect(c.groupsError.value).toBeNull();
    });

    it("takes them out of a group", async () => {
      const c = await open();
      await c.leaveGroup("grp_backend");
      expect(accessApi.removeGroupMember).toHaveBeenCalledWith(
        "grp_backend",
        "usr_maya",
      );
      expect(accessApi.fetchUserAccess).toHaveBeenCalledTimes(2);
    });

    it("shows the server's reason when joining a group fails", async () => {
      const c = await open();
      vi.mocked(accessApi.addGroupMember).mockRejectedValue(
        new ApiError(409, { ALREADY_MEMBER: "They're already in that group." }),
      );
      await c.joinGroup("grp_backend");
      expect(c.groupsError.value).toBe("They're already in that group.");
    });

    it("says leaving a group failed when the failure gives no reason", async () => {
      const c = await open();
      vi.mocked(accessApi.removeGroupMember).mockRejectedValue("boom");
      await c.leaveGroup("grp_backend");
      expect(c.groupsError.value).toBe(
        "Could not take them out of that group.",
      );
    });

    it("says nothing when joining is cancelled at reauthentication", async () => {
      const c = await open();
      vi.mocked(accessApi.addGroupMember).mockRejectedValue(
        new DOMException("Cancelled.", "AbortError"),
      );
      await c.joinGroup("grp_backend");
      expect(c.groupsError.value).toBeNull();
    });

    it("says nothing when leaving is cancelled at reauthentication", async () => {
      const c = await open();
      vi.mocked(accessApi.removeGroupMember).mockRejectedValue(
        new DOMException("Cancelled.", "AbortError"),
      );
      await c.leaveGroup("grp_backend");
      expect(c.groupsError.value).toBeNull();
    });
  });

  describe("root's page", () => {
    const signedIn: auditApi.AuditEvent = {
      id: "evt_1",
      actorType: "root",
      actorId: "usr_root",
      actorLabel: "root@dopbase.com",
      action: "login.succeeded",
      projectId: null,
      environmentId: null,
      resourceType: null,
      resourceId: null,
      ipAddress: "127.0.0.1",
      metadata: {},
      createdAt: "2026-11-04T09:12:00Z",
    };

    async function openRoot(
      capabilities: accessApi.Capability[] = [...MANAGER, "audit.read_all"],
    ) {
      route.params = { userId: "usr_root" };
      vi.mocked(usersApi.fetchUser).mockResolvedValue(root);
      return open(capabilities);
    }

    beforeEach(() => {
      vi.mocked(auditApi.listAuditEvents).mockResolvedValue({
        items: [signedIn],
        nextCursor: null,
      });
    });

    it.each(["user-access", "user-groups", "user-tokens", "user-danger"])(
      "sends %s to the overview",
      async (name) => {
        route.name = name;
        const c = await openRoot();
        expect(replace).toHaveBeenCalledWith({
          name: "user",
          params: { userId: "usr_root" },
        });
        expect(c.activeTab.value).toBe("overview");
        expect(tokensApi.listPersonalTokens).not.toHaveBeenCalled();
      },
    );

    it("leaves the overview where it is", async () => {
      await openRoot();
      expect(replace).not.toHaveBeenCalled();
    });

    it("never asks for root's access or the role list", async () => {
      const c = await openRoot();
      expect(c.user.value).toStrictEqual(root);
      expect(c.access.value).toBeNull();
      expect(accessApi.fetchUserAccess).not.toHaveBeenCalled();
      expect(rolesApi.fetchRoles).not.toHaveBeenCalled();
    });

    it("asks for root's last five events", async () => {
      await openRoot();
      expect(auditApi.listAuditEvents).toHaveBeenCalledWith(
        { actor: "usr_root", limit: 5 },
        expect.any(AbortSignal),
      );
    });

    it("shows root's activity to whoever reads the whole audit log", async () => {
      const c = await openRoot();
      expect(c.canSeeActivity.value).toBe(true);
    });

    it("dates each event relative to now and in full", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-11-04T12:12:00Z"));
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const c = await openRoot();
      expect(
        c.activity.value?.map(({ event, when, at }) => ({
          action: event.action,
          when,
          at,
        })),
      ).toEqual([
        {
          action: "login.succeeded",
          when: "3h ago",
          at: formatDateTime("2026-11-04T09:12:00Z"),
        },
      ]);
    });

    it("links to root's events in the audit log", async () => {
      const c = await openRoot();
      expect(c.auditLink.value).toEqual({
        name: "audit",
        query: { actor: "usr_root" },
      });
    });

    it("describes each event from its own record alone", async () => {
      vi.mocked(auditApi.listAuditEvents).mockResolvedValue({
        items: [
          {
            ...signedIn,
            id: "evt_2",
            action: "grant.set",
            projectId: "prj_pay",
            environmentId: "env_prod",
            metadata: { principal: "maya@dopbase.com", level: "read" },
          },
          {
            ...signedIn,
            id: "evt_3",
            action: "login.failed",
            metadata: { client: "dopbase-cli 0.2.0" },
          },
          {
            ...signedIn,
            id: "evt_4",
            action: "environment.created",
            projectId: "prj_pay",
            environmentId: "env_prod",
            metadata: { name: "prod" },
          },
        ],
        nextCursor: null,
      });
      const c = await openRoot();
      expect(
        c.activity.value?.map(({ tone, detail, origin }) => ({
          tone,
          detail,
          origin,
        })),
      ).toEqual([
        {
          tone: "accent",
          detail: "maya@dopbase.com · Read",
          origin: "127.0.0.1",
        },
        {
          tone: "crit",
          detail: "",
          origin: "127.0.0.1 · dopbase-cli 0.2.0",
        },
        { tone: "accent", detail: "prod", origin: "127.0.0.1" },
      ]);
      expect(projectsApi.listProjects).not.toHaveBeenCalled();
      expect(environmentsApi.listEnvironments).not.toHaveBeenCalled();
    });

    it("hides the activity from anyone who sees only part of the audit log", async () => {
      const c = await openRoot([...MANAGER, "audit.read"]);
      expect(c.canSeeActivity.value).toBe(false);
      expect(auditApi.listAuditEvents).not.toHaveBeenCalled();
    });

    it("shows no activity card on anyone else's page", async () => {
      signInAs([...MANAGER, "audit.read_all"]);
      const { controller: c } = mountController(useUserController);
      await settle();
      expect(c.canSeeActivity.value).toBe(false);
      expect(auditApi.listAuditEvents).not.toHaveBeenCalled();
    });

    it("says so when the activity can't load", async () => {
      vi.mocked(auditApi.listAuditEvents).mockRejectedValue(
        new ApiError(500, { INTERNAL_ERROR: "An internal error occurred." }),
      );
      const c = await openRoot();
      expect(c.activityError.value).toBe("An internal error occurred.");
      expect(c.activity.value).toEqual([]);
    });

    it("shows when root last signed in", async () => {
      vi.mocked(usersApi.fetchUser).mockResolvedValue({
        ...root,
        lastSignInAt: "2026-11-04T09:12:00Z",
      });
      route.params = { userId: "usr_root" };
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-11-04T12:12:00Z"));
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const c = await open();
      expect(c.lastSignIn.value).toBe(
        `3h ago · ${formatDateTime("2026-11-04T09:12:00Z")}`,
      );
    });
  });

  describe("tokens", () => {
    it("lists their tokens only once the Tokens tab opens", async () => {
      await open();
      expect(tokensApi.listPersonalTokens).not.toHaveBeenCalled();

      route.name = "user-tokens";
      await settle();
      expect(tokensApi.listPersonalTokens).toHaveBeenCalledWith(
        "usr_maya",
        expect.any(AbortSignal),
      );
    });

    it("never shows the previous account's tokens", async () => {
      route.name = "user-tokens";
      let answerMaya!: (tokens: tokensApi.PersonalToken[]) => void;
      vi.mocked(tokensApi.listPersonalTokens).mockImplementation((id) =>
        id === "usr_maya"
          ? new Promise((resolve) => (answerMaya = resolve))
          : Promise.resolve([tokenFixture({ id: "pat_sam", userId: id })]),
      );
      const c = await open();

      route.params = { userId: "usr_sam" };
      await vi.waitFor(() =>
        expect(c.tokens.value?.map((token) => token.id)).toEqual(["pat_sam"]),
      );
      answerMaya([tokenFixture({ id: "pat_maya", userId: "usr_maya" })]);
      await settle();

      expect(c.tokens.value?.map((token) => token.id)).toEqual(["pat_sam"]);
    });

    it("describes each token's scope, state, expiry and last use", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-11-28T12:00:00Z"));
      onTestFinished(() => {
        vi.useRealTimers();
      });
      route.name = "user-tokens";
      vi.mocked(tokensApi.listPersonalTokens).mockResolvedValue([
        tokenFixture({ id: "pat_all", userId: "usr_maya", expiresAt: null }),
        tokenFixture({
          id: "pat_pay",
          userId: "usr_maya",
          scopeType: "project",
          scopeLabel: "payments",
          lastUsedAt: "2026-11-28T11:55:00Z",
        }),
        tokenFixture({
          id: "pat_old",
          userId: "usr_maya",
          revokedAt: "2026-10-20T00:00:00Z",
        }),
        tokenFixture({
          id: "pat_late",
          userId: "usr_maya",
          expiresAt: "2026-11-28T11:59:00Z",
        }),
      ]);
      const c = await open();

      expect(
        c.tokenRows.value.map(({ token, scope, state, expires, lastUsed }) => ({
          id: token.id,
          scope,
          state,
          expires,
          lastUsed,
        })),
      ).toEqual([
        {
          id: "pat_all",
          scope: "All projects they reach",
          state: "active",
          expires: "Never",
          lastUsed: "Never",
        },
        {
          id: "pat_pay",
          scope: "payments",
          state: "active",
          expires: formatDate("2099-01-01T00:00:00Z"),
          lastUsed: "5m ago",
        },
        {
          id: "pat_old",
          scope: "All projects they reach",
          state: "revoked",
          expires: formatDate("2099-01-01T00:00:00Z"),
          lastUsed: "Never",
        },
        {
          id: "pat_late",
          scope: "All projects they reach",
          state: "expired",
          expires: formatDate("2026-11-28T11:59:00Z"),
          lastUsed: "Never",
        },
      ]);
    });

    it("lets only holders of tokens.revoke_others revoke their tokens", async () => {
      const without = await open();
      expect(without.canRevokeTokens.value).toBe(false);

      freshPinia();
      const holder = await open([...MANAGER, "tokens.revoke_others"]);
      expect(holder.canRevokeTokens.value).toBe(true);
    });

    it("revokes a token and refreshes the list", async () => {
      route.name = "user-tokens";
      const c = await open();
      const token = tokenFixture({ id: "pat_ci", userId: "usr_maya" });

      await c.revokeToken(token);

      expect(tokensApi.revokePersonalToken).toHaveBeenCalledWith(
        "usr_maya",
        "pat_ci",
      );
      expect(tokensApi.listPersonalTokens).toHaveBeenCalledTimes(2);
      expect(c.tokensError.value).toBeNull();
    });

    it("shows why revoking failed", async () => {
      route.name = "user-tokens";
      vi.mocked(tokensApi.revokePersonalToken).mockRejectedValue(
        new ApiError(409, { TOKEN_REVOKED: "That token is already revoked." }),
      );
      const c = await open();
      await c.revokeToken(tokenFixture());
      expect(c.tokensError.value).toBe("That token is already revoked.");
    });

    it("leaves revoking quietly when the reauthentication is cancelled", async () => {
      route.name = "user-tokens";
      vi.mocked(tokensApi.revokePersonalToken).mockRejectedValue(
        new DOMException("Cancelled.", "AbortError"),
      );
      const c = await open();
      await c.revokeToken(tokenFixture());
      expect(c.tokensError.value).toBeNull();
    });

    it("shows an empty list with a reason when tokens can't load", async () => {
      route.name = "user-tokens";
      vi.mocked(tokensApi.listPersonalTokens).mockRejectedValue("boom");
      const c = await open();
      expect(c.tokens.value).toEqual([]);
      expect(c.tokensError.value).toBe("Could not load their tokens.");
    });
  });

  describe("changing the account", () => {
    it("reloads the page after an edit", async () => {
      const c = await open();
      c.editOpen.value = true;
      await c.edited();
      expect(c.editOpen.value).toBe(false);
      expect(usersApi.fetchUser).toHaveBeenCalledTimes(2);
    });

    it("stays on the page and reloads it after disabling them", async () => {
      const c = await open();
      c.actions.ask("disable", maya);
      await c.actions.confirm();
      expect(usersApi.disableUser).toHaveBeenCalledWith("usr_maya");
      expect(usersApi.fetchUser).toHaveBeenCalledTimes(2);
      expect(push).not.toHaveBeenCalled();
    });

    it("goes back to the users list after deleting them", async () => {
      const c = await open();
      c.actions.ask("delete", maya);
      await c.actions.confirm();
      expect(usersApi.deleteUser).toHaveBeenCalledWith("usr_maya");
      expect(push).toHaveBeenCalledWith({ name: "users" });
      expect(usersApi.fetchUser).toHaveBeenCalledTimes(1);
    });
  });
});
