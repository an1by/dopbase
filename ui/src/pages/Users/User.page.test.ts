/* eslint-disable vue/one-component-per-file */
import { createApp, defineComponent, h, nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installQueryLayer } from "~/tests/pinia";
import * as usersApi from "~/services/users.api";
import * as agentsApi from "~/services/agents.api";
import * as rolesApi from "~/services/roles.api";
import * as accessApi from "~/services/access.api";
import * as authApi from "~/services/auth.api";
import * as tokensApi from "~/services/personal-tokens.api";
import * as auditApi from "~/services/audit.api";
import { ApiError } from "~/services/http.client";
import { useAuthStore } from "~/stores/auth.store";
import {
  accessFixture,
  groupDetailFixture,
  groupSummaryFixture,
  maya,
  memberRole,
  root,
  settle,
  signInAs,
  tokenFixture,
  userFixture,
  viewerRole,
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
vi.mock("~/services/roles.api", async (original) => ({
  ...(await original<typeof rolesApi>()),
  fetchRoles: vi.fn(),
}));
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
  removeGrant: vi.fn(),
  setGrant: vi.fn(),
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

import UserPage from "./User.page.vue";

const MANAGER: accessApi.Capability[] = [
  "users.view",
  "users.manage",
  "groups.manage",
  "tokens.revoke_others",
];

const backend = groupSummaryFixture();
const frontend = groupSummaryFixture({ id: "grp_frontend", name: "Frontend" });

const event: auditApi.AuditEvent = {
  id: "evt_1",
  actorType: "root",
  actorId: "usr_root",
  actorLabel: "root@dopbase.com",
  action: "grant.set",
  projectId: "prj_pay",
  environmentId: null,
  resourceType: null,
  resourceId: null,
  ipAddress: "127.0.0.1",
  metadata: { principal: "maya@dopbase.com", level: "read" },
  createdAt: "2026-11-04T09:12:00Z",
};

let app: ReturnType<typeof createApp> | null = null;

async function mountPage(
  capabilities: accessApi.Capability[] = MANAGER,
  adminId = "usr_lead",
  tweak: (
    session: NonNullable<ReturnType<typeof useAuthStore>["session"]>,
  ) => void = () => {},
): Promise<HTMLElement> {
  signInAs(capabilities, { adminId });
  tweak(useAuthStore().session!);
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(UserPage) });
  installQueryLayer(app);
  app.config.globalProperties.$router = {
    push,
    replace,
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
  return Array.from(document.querySelectorAll("button")).find((candidate) =>
    candidate.textContent?.trim().startsWith(text),
  );
}

/** A button inside the open dialog. */
function dialogButton(text: string): HTMLButtonElement | undefined {
  return Array.from(
    document.querySelectorAll<HTMLButtonElement>("[role='dialog'] button"),
  ).find((candidate) => candidate.textContent?.trim() === text);
}

function testId(id: string): HTMLElement | null {
  return document.querySelector(`[data-testid="${id}"]`);
}

async function click(element: HTMLElement | undefined | null): Promise<void> {
  expect(element).toBeTruthy();
  element!.click();
  await settle();
  await nextTick();
}

beforeEach(() => {
  route.name = "user";
  route.params = { userId: "usr_maya" };
  vi.mocked(usersApi.fetchUser).mockResolvedValue(maya);
  vi.mocked(usersApi.fetchUsers).mockResolvedValue([root, maya]);
  vi.mocked(agentsApi.fetchAgent).mockRejectedValue(
    new ApiError(404, { AGENT_NOT_FOUND: "No agent with that id." }),
  );
  vi.mocked(accessApi.fetchUserAccess).mockResolvedValue(accessFixture());
  vi.mocked(accessApi.fetchGroups).mockResolvedValue([backend, frontend]);
  vi.mocked(accessApi.addGroupMember).mockResolvedValue(groupDetailFixture());
  vi.mocked(accessApi.removeGroupMember).mockResolvedValue(
    groupDetailFixture(),
  );
  vi.mocked(rolesApi.fetchRoles).mockResolvedValue([memberRole, viewerRole]);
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
  vi.mocked(usersApi.enableUser).mockResolvedValue(maya);
  vi.mocked(usersApi.unlinkUserSso).mockResolvedValue(maya);
  vi.mocked(usersApi.deleteUser).mockResolvedValue();
  vi.mocked(usersApi.updateUser).mockResolvedValue(maya);
  vi.mocked(auditApi.listAuditEvents).mockResolvedValue({
    items: [event, { ...event, id: "evt_2", metadata: {}, ipAddress: null }],
    nextCursor: null,
  });
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("User page", () => {
  describe("loading", () => {
    it("shows a skeleton until the account answers", async () => {
      vi.mocked(usersApi.fetchUser).mockReturnValue(new Promise(() => {}));
      const host = await mountPage();
      expect(
        host.querySelectorAll("[aria-hidden='true'].animate-pulse").length,
      ).toBeGreaterThan(0);
      expect(host.querySelector("[data-testid='user-overview']")).toBeNull();
    });

    it("says why the account can't load", async () => {
      vi.mocked(usersApi.fetchUser).mockRejectedValue(
        new ApiError(500, { INTERNAL: "Boom." }),
      );
      const host = await mountPage();
      expect(host.textContent).toContain("Boom.");
    });

    it("shows the account once trying again works", async () => {
      vi.mocked(usersApi.fetchUser).mockRejectedValueOnce(
        new ApiError(500, { INTERNAL: "Boom." }),
      );
      await mountPage();
      await click(button("Try again"));
      await settle();
      expect(testId("user-overview")).not.toBeNull();
    });
  });

  describe("overview", () => {
    /** A Viewer who also signs in with SSO, in one group with one grant. */
    function viewerWithSso(): void {
      vi.mocked(usersApi.fetchUser).mockResolvedValue(
        userFixture({
          roleId: "rol_viewer",
          roleName: "Viewer",
          ssoLinked: true,
          lastSignInAt: "2026-11-01T00:00:00Z",
        }),
      );
      vi.mocked(accessApi.fetchUserAccess).mockResolvedValue(
        accessFixture({ groups: [backend] }),
      );
    }

    it("marks a custom role", async () => {
      viewerWithSso();
      await mountPage();
      expect(testId("user-overview")!.textContent).toContain("custom");
    });

    it("notes single sign-on beside a password", async () => {
      viewerWithSso();
      await mountPage();
      expect(testId("user-overview")!.textContent).toContain("+ sso");
    });

    it("counts a single grant", async () => {
      viewerWithSso();
      await mountPage();
      expect(testId("user-overview")!.textContent).toMatch(/\b1 grant,/);
    });

    it("counts a single group", async () => {
      viewerWithSso();
      await mountPage();
      expect(testId("user-overview")!.textContent).toContain("1 group.");
    });

    it("shows the Danger zone to someone who manages users", async () => {
      const host = await mountPage();
      expect(host.textContent).toContain("Danger zone");
    });

    /** Two grants, reached also through two groups. */
    function twoGrantsTwoGroups(): void {
      vi.mocked(accessApi.fetchUserAccess).mockResolvedValue(
        accessFixture({
          groups: [backend, frontend],
          grants: [
            accessFixture().grants[0]!,
            { ...accessFixture().grants[0]!, id: "grt_2" },
          ],
        }),
      );
    }

    it("counts several grants", async () => {
      twoGrantsTwoGroups();
      await mountPage();
      expect(testId("user-overview")!.textContent).toMatch(/\b2 grants,/);
    });

    it("counts several groups", async () => {
      twoGrantsTwoGroups();
      await mountPage();
      expect(testId("user-overview")!.textContent).toContain("2 groups.");
    });

    it("hides the editor and the Danger zone from someone who only views", async () => {
      const host = await mountPage(["users.view"]);
      expect(testId("edit-user")).toBeNull();
      expect(host.textContent).not.toContain("Danger zone");
    });

    it("falls back to the fixed role when the account has no role name", async () => {
      vi.mocked(usersApi.fetchUser).mockResolvedValue(
        userFixture({ roleName: undefined }),
      );
      await mountPage();
      expect(testId("user-overview")!.textContent).toContain("member");
    });

    it("opens the editor", async () => {
      await mountPage();
      await click(testId("edit-user"));
      expect(testId("user-dialog")).not.toBeNull();
    });

    it("closes the editor without saving", async () => {
      await mountPage();
      await click(testId("edit-user"));
      await click(button("Cancel"));
      expect(testId("user-dialog")).toBeNull();
      expect(usersApi.updateUser).not.toHaveBeenCalled();
    });

    it("saves the new email for this account", async () => {
      await mountPage();
      await click(testId("edit-user"));
      const email = document.querySelector<HTMLInputElement>(
        "input[name='email']",
      )!;
      email.value = "maya.k@dopbase.com";
      email.dispatchEvent(new Event("input"));
      await settle();
      await click(testId("user-dialog-submit"));
      expect(usersApi.updateUser).toHaveBeenCalledWith("usr_maya", {
        email: "maya.k@dopbase.com",
      });
    });

    it("closes the editor once the edit is saved", async () => {
      await mountPage();
      await click(testId("edit-user"));
      await click(testId("user-dialog-submit"));
      await settle();
      expect(testId("user-dialog")).toBeNull();
    });

    it("offers only a new password without RBAC", async () => {
      await mountPage(MANAGER, "usr_lead", (session) => {
        session.features = [];
      });
      expect(testId("edit-user")?.textContent).toContain("Set password");
    });
  });

  describe("root", () => {
    beforeEach(() => {
      route.params = { userId: "usr_root" };
      vi.mocked(usersApi.fetchUser).mockResolvedValue(root);
    });

    /** Single sign-on is on for the instance. */
    function ssoOn(): void {
      vi.mocked(authApi.fetchAuthMethods).mockResolvedValue({
        password: true,
        passwordForm: true,
        sso: { name: "Okta" },
        cliBrowser: true,
      });
    }

    /** Root has linked single sign-on and has no events yet. */
    function linkedRootWithNoEvents(): void {
      vi.mocked(usersApi.fetchUser).mockResolvedValue({
        ...root,
        ssoLinked: true,
        lastSignInAt: "2026-11-01T00:00:00Z",
      });
      ssoOn();
      vi.mocked(auditApi.listAuditEvents).mockResolvedValue({
        items: [],
        nextCursor: null,
      });
    }

    it("offers root a link to change its own password", async () => {
      await mountPage(["audit.read_all"], "usr_root");
      expect(testId("root-overview")!.textContent).toContain(
        "Change your password",
      );
    });

    it("says root hasn't linked single sign-on yet", async () => {
      ssoOn();
      await mountPage(["audit.read_all"], "usr_root");
      expect(testId("root-overview")!.textContent).toContain("Not linked yet");
    });

    it("lists root's recent events", async () => {
      await mountPage(["audit.read_all"], "usr_root");
      expect(
        document.querySelectorAll("[data-testid='activity-row']"),
      ).toHaveLength(2);
    });

    it("describes what each event changed", async () => {
      await mountPage(["audit.read_all"], "usr_root");
      expect(
        document.querySelector("[data-testid='activity-row']")!.textContent,
      ).toContain("maya@dopbase.com · Read");
    });

    it("says root's single sign-on is linked", async () => {
      linkedRootWithNoEvents();
      await mountPage(["audit.read_all"]);
      expect(testId("root-overview")!.textContent).toContain("Linked");
    });

    it("notes single sign-on beside root's password", async () => {
      linkedRootWithNoEvents();
      await mountPage(["audit.read_all"]);
      expect(testId("root-overview")!.textContent).toContain("+ sso");
    });

    it("says root has done nothing yet", async () => {
      linkedRootWithNoEvents();
      await mountPage(["audit.read_all"]);
      expect(testId("root-activity")!.textContent).toContain(
        "Root hasn't done anything yet.",
      );
    });

    it("shows a skeleton while the activity loads", async () => {
      vi.mocked(auditApi.listAuditEvents).mockReturnValue(
        new Promise(() => {}),
      );
      await mountPage(["audit.read_all"]);
      const card = testId("root-activity")!;
      expect(
        card.querySelector("[aria-hidden='true'].animate-pulse"),
      ).not.toBeNull();
      expect(card.textContent).not.toContain("Root hasn't done anything yet.");
    });

    it("says single sign-on isn't set up on this instance", async () => {
      const host = await mountPage(["audit.read_all"]);
      expect(host.textContent).toContain("Not set up on this instance");
    });

    it("says so when the activity can't load", async () => {
      vi.mocked(auditApi.listAuditEvents).mockRejectedValue(
        new ApiError(500, { INTERNAL: "Broken." }),
      );
      const host = await mountPage(["audit.read_all"]);
      expect(testId("root-activity")?.textContent).toContain("Broken.");
      expect(host.textContent).not.toContain("Root hasn't done anything yet.");
    });

    it("hides the activity from those who can't read it all", async () => {
      await mountPage([]);
      expect(testId("root-activity")).toBeNull();
    });
  });

  describe("access", () => {
    it("lists their grants", async () => {
      route.name = "user-access";
      vi.mocked(accessApi.fetchUserAccess).mockResolvedValue(
        accessFixture({ groups: [backend, frontend] }),
      );
      await mountPage();
      expect(testId("access-grants")?.textContent).toContain("payments");
      expect(testId("access-grants")?.textContent).toContain(
        "from the Backend and Frontend groups.",
      );
    });
  });

  describe("groups", () => {
    beforeEach(() => {
      route.name = "user-groups";
    });

    it("says when they aren't in any group", async () => {
      await mountPage();
      expect(testId("user-groups")?.textContent).toContain(
        "isn't in any group",
      );
    });

    it("adds them to a group", async () => {
      vi.mocked(accessApi.fetchUserAccess).mockResolvedValue(
        accessFixture({ groups: [backend] }),
      );
      await mountPage();
      await click(button("Add to a group"));
      await click(button("Frontend"));
      expect(accessApi.addGroupMember).toHaveBeenCalledWith(
        "grp_frontend",
        "usr_maya",
      );
    });

    it("takes them out of a group", async () => {
      vi.mocked(accessApi.fetchUserAccess).mockResolvedValue(
        accessFixture({ groups: [backend] }),
      );
      await mountPage();
      await click(button("Take out"));
      expect(accessApi.removeGroupMember).toHaveBeenCalledWith(
        "grp_backend",
        "usr_maya",
      );
    });

    it("shows why a group change failed", async () => {
      vi.mocked(accessApi.fetchUserAccess).mockResolvedValue(
        accessFixture({ groups: [backend] }),
      );
      vi.mocked(accessApi.removeGroupMember).mockRejectedValue(
        new ApiError(500, { INTERNAL: "Nope." }),
      );
      await mountPage();
      await click(button("Take out"));
      expect(testId("user-groups")?.textContent).toContain("Nope.");
    });

    it("reads only for someone who can't manage groups", async () => {
      vi.mocked(accessApi.fetchUserAccess).mockResolvedValue(
        accessFixture({ groups: [backend] }),
      );
      await mountPage(["users.view"]);
      expect(button("Take out")).toBeUndefined();
      expect(testId("user-groups")?.textContent).toContain("Backend");
    });
  });

  describe("tokens", () => {
    beforeEach(() => {
      route.name = "user-tokens";
    });

    it("says when they have none", async () => {
      await mountPage();
      expect(testId("user-tokens")?.textContent).toContain(
        "No personal tokens.",
      );
    });

    it("waits for the list", async () => {
      vi.mocked(tokensApi.listPersonalTokens).mockReturnValue(
        new Promise(() => {}),
      );
      await mountPage();
      expect(testId("user-tokens")?.textContent).not.toContain(
        "No personal tokens.",
      );
    });

    /** An active token, an expired one and a revoked one. */
    function threeTokens(): void {
      vi.mocked(tokensApi.listPersonalTokens).mockResolvedValue([
        tokenFixture({
          scopeLabel: "payments",
          lastUsedAt: "2026-10-30T00:00:00Z",
        }),
        tokenFixture({
          id: "pat_2",
          name: "old",
          expiresAt: "2020-01-01T00:00:00Z",
        }),
        tokenFixture({
          id: "pat_3",
          name: "gone",
          expiresAt: null,
          revokedAt: "2026-10-01T00:00:00Z",
        }),
      ]);
    }

    function tokenRow(name: string): HTMLElement {
      return Array.from(
        testId("user-tokens")!.querySelectorAll<HTMLElement>("tbody tr"),
      ).find(
        (row) => row.querySelector(".font-mono")?.textContent?.trim() === name,
      )!;
    }

    it("marks each token's state on its row", async () => {
      threeTokens();
      await mountPage();
      expect(tokenRow("ci-deploy").textContent).toContain("active");
      expect(tokenRow("old").textContent).toContain("expired");
      expect(tokenRow("gone").textContent).toContain("revoked");
    });

    it("offers Revoke only on the active token", async () => {
      threeTokens();
      await mountPage();
      const revoke = Array.from(
        testId("user-tokens")!.querySelectorAll("button"),
      ).filter((candidate) => candidate.textContent?.trim() === "Revoke");
      expect(revoke).toHaveLength(1);
      expect(tokenRow("ci-deploy").contains(revoke[0]!)).toBe(true);
    });

    it("revokes an active token", async () => {
      threeTokens();
      await mountPage();
      await click(button("Revoke"));
      expect(tokensApi.revokePersonalToken).toHaveBeenCalledWith(
        "usr_maya",
        "pat_1",
      );
    });

    it("says so when the list can't load", async () => {
      vi.mocked(tokensApi.listPersonalTokens).mockRejectedValue(
        new ApiError(500, { INTERNAL: "No tokens for you." }),
      );
      await mountPage();
      expect(testId("user-tokens")?.textContent).toContain(
        "No tokens for you.",
      );
    });
  });

  describe("danger zone", () => {
    beforeEach(() => {
      route.name = "user-danger";
    });

    it("unlinks single sign-on once confirmed", async () => {
      vi.mocked(usersApi.fetchUser).mockResolvedValue(
        userFixture({ ssoLinked: true }),
      );
      await mountPage();
      await click(button("Unlink"));
      await click(dialogButton("Unlink"));
      expect(usersApi.unlinkUserSso).toHaveBeenCalledWith("usr_maya");
    });

    it("asks before disabling and sends nothing on cancel", async () => {
      await mountPage();
      await click(testId("disable-user"));
      expect(document.body.textContent).toContain("Disable maya@dopbase.com?");
      await click(button("Cancel"));
      expect(usersApi.disableUser).not.toHaveBeenCalled();
      expect(document.querySelector("[role='dialog']")).toBeNull();
    });

    it("turns a disabled account back on", async () => {
      vi.mocked(usersApi.fetchUser).mockResolvedValue(
        userFixture({ status: "disabled" }),
      );
      await mountPage();
      expect(testId("user-danger")?.textContent).toContain(
        "Turn the account back on",
      );
      await click(testId("enable-user"));
      await click(dialogButton("Turn back on"));
      expect(usersApi.enableUser).toHaveBeenCalledWith("usr_maya");
    });

    it("keeps a disabled account off while the limit is full", async () => {
      vi.mocked(usersApi.fetchUser).mockResolvedValue(
        userFixture({ status: "disabled" }),
      );
      vi.mocked(usersApi.fetchUsers).mockResolvedValue([
        userFixture({ id: "usr_a" }),
      ]);
      const host = await mountPage(MANAGER, "usr_lead", (session) => {
        session.maxUsers = 1;
      });
      expect(host.textContent).toContain("at its user limit");
      expect(
        (testId("enable-user") as HTMLButtonElement | null)?.disabled,
      ).toBe(true);
    });

    it("deletes the account and goes back to the list", async () => {
      await mountPage();
      await click(testId("delete-user"));
      const input = document.querySelector<HTMLInputElement>(
        "[role='dialog'] input",
      )!;
      input.value = "maya@dopbase.com";
      input.dispatchEvent(new Event("input"));
      await nextTick();
      await click(dialogButton("Delete account"));
      expect(usersApi.deleteUser).toHaveBeenCalledWith("usr_maya");
      expect(push).toHaveBeenCalledWith({ name: "users" });
    });
  });
});
