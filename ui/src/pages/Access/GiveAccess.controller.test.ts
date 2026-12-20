import { beforeEach, describe, expect, it, vi } from "vitest";
import { useQueryCache } from "@pinia/colada";
import { freshPinia } from "~/tests/pinia";
import { keys } from "~/queries/keys";
import {
  principalMeta,
  projectMeta,
  useGiveAccessController,
} from "./GiveAccess.controller";
import * as accessApi from "~/services/access.api";
import * as projectsApi from "~/services/projects.api";
import * as environmentsApi from "~/services/environments.api";
import * as usersApi from "~/services/users.api";
import * as agentsApi from "~/services/agents.api";
import type { Environment, Project } from "~/services";
import { ApiError } from "~/services/http.client";
import { mountController } from "~/tests/mount-controller";
import {
  accessFixture,
  agentFixture,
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
  userFixture,
} from "~/tests/people";

const { route, push } = await vi.hoisted(async () => {
  const { reactive } = await import("vue");
  return {
    route: reactive({
      name: "user-access-give" as string,
      params: { userId: "usr_maya" } as Record<string, string>,
    }),
    push: vi.fn(),
  };
});

vi.mock("vue-router", () => ({
  useRoute: () => route,
  useRouter: () => ({ push }),
}));
vi.mock("~/services/access.api", async (original) => ({
  ...(await original<typeof accessApi>()),
  fetchUserAccess: vi.fn(),
  fetchGroup: vi.fn(),
  fetchGroups: vi.fn(),
  fetchProjectAccess: vi.fn(),
  setGrant: vi.fn(),
}));
vi.mock("~/services/projects.api");
vi.mock("~/services/environments.api");
vi.mock("~/services/users.api");
vi.mock("~/services/agents.api");

const project = (overrides: Partial<Project>): Project => ({
  id: "prj_pay",
  name: "payments",
  level: "project_manager",
  createdAt: "",
  updatedAt: "",
  ...overrides,
});
const environment = (overrides: Partial<Environment>): Environment => ({
  id: "env_staging",
  projectId: "prj_pay",
  projectName: "payments",
  name: "staging",
  protected: false,
  level: "manage",
  createdAt: "",
  updatedAt: "",
  ...overrides,
});

const prodGrant = grantFixture({
  id: "grt_prod",
  scopeType: "environment",
  scopeId: "env_prod",
  scopeLabel: "payments/prod",
  level: "metadata",
});

beforeEach(() => {
  freshPinia();
  vi.clearAllMocks();
  route.name = "user-access-give";
  route.params = { userId: "usr_maya" };
  vi.mocked(agentsApi.fetchAgent).mockResolvedValue(reviewBot);
  vi.mocked(agentsApi.fetchAgentAccess).mockResolvedValue(
    accessFixture({
      userId: "usr_bot",
      email: "review-bot",
      roleName: "AI agent",
      grants: [],
    }),
  );
  vi.mocked(accessApi.fetchUserAccess).mockResolvedValue(
    accessFixture({
      grants: [
        grantFixture(),
        prodGrant,
        // Held through a group: not theirs to replace.
        grantFixture({
          id: "grt_group",
          principalType: "group",
          principalId: "grp_backend",
          scopeId: "prj_data",
          scopeLabel: "data",
          projectId: "prj_data",
        }),
      ],
    }),
  );
  vi.mocked(projectsApi.listProjects).mockResolvedValue([
    project({ id: "prj_search", name: "search", level: "read" }),
    project({}),
    project({ id: "prj_data", name: "data" }),
  ]);
  vi.mocked(environmentsApi.listEnvironments).mockResolvedValue([
    environment({}),
    environment({ id: "env_prod", name: "prod", protected: true }),
    environment({ id: "env_qa", name: "qa" }),
    environment({ id: "env_data", projectId: "prj_data", name: "main" }),
  ]);
  vi.mocked(accessApi.setGrant).mockResolvedValue(grantFixture());
});

async function open() {
  const { controller } = mountController(useGiveAccessController);
  await settle();
  return controller;
}

describe("useGiveAccessController", () => {
  it("gives access to the person on the route, capped by their role", async () => {
    const page = await open();
    expect(page.principal.value).toEqual({
      type: "user",
      id: "usr_maya",
      label: "maya@dopbase.com",
      maxLevel: "project_manager",
    });
  });

  it("offers only projects you manage, with what they hold directly", async () => {
    const page = await open();
    expect(
      page.manageable.value.map((choice) => [
        choice.project.name,
        choice.environmentCount,
        choice.current,
      ]),
    ).toEqual([
      ["data", 1, null],
      ["payments", 3, "write"],
    ]);
  });

  it("chooses no project until you pick one of several", async () => {
    const page = await open();
    expect(page.projectId.value).toBe("");
  });

  it("filters projects by name", async () => {
    const page = await open();
    page.projectFilter.value = "pay";
    expect(page.visibleProjects.value.map((c) => c.project.name)).toEqual([
      "payments",
    ]);
  });

  it("describes each project by its environments and what they hold now", async () => {
    const page = await open();
    expect(page.manageable.value.map(projectMeta)).toEqual([
      "1 environment",
      "3 environments · has Write now",
    ]);
  });

  it("chooses the project when you manage only one", async () => {
    vi.mocked(projectsApi.listProjects).mockResolvedValueOnce([project({})]);
    const page = await open();
    expect(page.project.value?.name).toBe("payments");
  });

  it("gives a whole project and goes back to the Access tab", async () => {
    const page = await open();
    page.chooseProject("prj_data");
    page.level.value = "write";
    expect(page.planned.value).toEqual([
      {
        scopeType: "project",
        scopeId: "prj_data",
        label: "data",
        replaces: null,
      },
    ]);
    expect(page.summary.value).toBe(
      "maya@dopbase.com will be able to read and change secrets in all of data.",
    );
    expect(await page.submit()).toBe(true);
    expect(accessApi.setGrant).toHaveBeenCalledWith({
      principalType: "user",
      principalId: "usr_maya",
      scopeType: "project",
      scope: "prj_data",
      level: "write",
    });
    expect(push).toHaveBeenCalledWith({
      name: "user-access",
      params: { userId: "usr_maya" },
    });
  });

  it("gives several environments one grant each and says what it replaces", async () => {
    const page = await open();
    page.chooseProject("prj_pay");
    page.where.value = "environment";
    page.toggleEnvironment("env_staging", true);
    page.toggleEnvironment("env_prod", true);
    page.level.value = "read";
    expect(
      page.planned.value.map((grant) => [grant.label, grant.replaces]),
    ).toEqual([
      ["payments / prod", "metadata"],
      ["payments / staging", null],
    ]);
    expect(await page.submit()).toBe(true);
    expect(
      vi
        .mocked(accessApi.setGrant)
        .mock.calls.map(([request]) => request.scope),
    ).toEqual(["env_prod", "env_staging"]);
  });

  it("sums up several environments in one sentence", async () => {
    const page = await open();
    page.chooseProject("prj_pay");
    page.where.value = "environment";
    page.toggleEnvironment("env_staging", true);
    page.toggleEnvironment("env_prod", true);
    page.level.value = "read";
    expect(page.summary.value).toBe(
      "maya@dopbase.com will be able to read secrets in payments / prod and staging.",
    );
  });

  it("filters environments by name", async () => {
    const page = await open();
    page.chooseProject("prj_pay");
    page.where.value = "environment";
    page.environmentFilter.value = "Q";
    expect(
      page.visibleEnvironments.value.map((c) => c.environment.name),
    ).toEqual(["qa"]);
  });

  it("clears the environment choice and filter when the project changes", async () => {
    const page = await open();
    page.chooseProject("prj_pay");
    page.where.value = "environment";
    page.environmentFilter.value = "Q";
    page.toggleEnvironment("env_qa", true);
    page.chooseProject("prj_data");
    expect(page.environmentIds.value).toEqual([]);
    expect(page.environmentFilter.value).toBe("");
  });

  it("asks for at least one environment before saving", async () => {
    const page = await open();
    page.chooseProject("prj_pay");
    page.where.value = "environment";
    expect(await page.submit()).toBe(false);
    expect(page.error.value).toBe("Choose at least one environment.");
    expect(accessApi.setGrant).not.toHaveBeenCalled();
  });

  it("swaps Project manager for Manage on environments, and None back on a project", async () => {
    const page = await open();
    page.chooseProject("prj_pay");
    page.level.value = "project_manager";
    page.where.value = "environment";
    await settle();
    expect(page.level.value).toBe("manage");
    page.level.value = "none";
    page.where.value = "project";
    await settle();
    expect(page.level.value).toBe("metadata");
  });

  it("names the protected environments a whole-project grant skips", async () => {
    const page = await open();
    page.chooseProject("prj_pay");
    page.level.value = "read";
    expect(page.protectedNote.value).toBe(
      "prod is protected, so this grant doesn't reach it. Give access to it on its own.",
    );
    page.level.value = "project_manager";
    expect(page.protectedNote.value).toBe("");
  });

  it("shows levels above an agent's role but won't give them", async () => {
    route.name = "agent-access-give";
    route.params = { agentId: "usr_bot" };
    vi.mocked(agentsApi.fetchAgentAccess).mockResolvedValueOnce(
      accessFixture({
        userId: "usr_bot",
        email: "review-bot",
        maxLevel: "read",
        grants: [],
      }),
    );
    const page = await open();
    page.chooseProject("prj_pay");
    page.level.value = "write";
    expect(await page.submit()).toBe(false);
    expect(page.error.value).toBe("Their role allows up to Read.");
    expect(accessApi.setGrant).not.toHaveBeenCalled();
  });

  it("goes back to the agent's page on cancel", async () => {
    route.name = "agent-access-give";
    route.params = { agentId: "usr_bot" };
    const page = await open();
    page.cancel();
    expect(push).toHaveBeenCalledWith({
      name: "agent",
      params: { agentId: "usr_bot" },
    });
  });

  describe("for your own AI agent", () => {
    beforeEach(() => {
      route.name = "agent-access-give";
      route.params = { agentId: "usr_bot" };
      signInAs(["tokens.personal", "agents.view"], {
        adminId: "usr_maya",
        role: "member",
      });
      vi.mocked(agentsApi.fetchAgentAccess).mockResolvedValue(
        accessFixture({
          userId: "usr_bot",
          email: "review-bot",
          maxLevel: "write",
          grants: [],
        }),
      );
      // Maya has Write on payments and Read on search, and manages neither.
      vi.mocked(projectsApi.listProjects).mockResolvedValue([
        project({ level: "write" }),
        project({ id: "prj_search", name: "search", level: "read" }),
      ]);
      vi.mocked(environmentsApi.listEnvironments).mockResolvedValue([
        environment({ level: "write" }),
        environment({ id: "env_qa", name: "qa", level: "read" }),
        environment({
          id: "env_search",
          projectId: "prj_search",
          projectName: "search",
          name: "dev",
          level: "read",
        }),
      ]);
    });

    it("offers every project you reach, not only ones you manage", async () => {
      const page = await open();

      expect(page.forOwnAgent.value).toBe(true);
      expect(
        page.manageable.value.map((choice) => choice.project.name),
      ).toEqual(["payments", "search"]);
    });

    it("offers levels up to your own on the project", async () => {
      const page = await open();
      page.chooseProject("prj_pay");
      await settle();

      expect(
        page.levels.value
          .filter((choice) => !choice.disabled)
          .map((choice) => choice.level),
      ).toEqual(["metadata", "read", "write"]);

      page.chooseProject("prj_search");
      await settle();
      expect(
        page.levels.value
          .filter((choice) => !choice.disabled)
          .map((choice) => choice.level),
      ).toEqual(["metadata", "read"]);
    });

    it("won't give more than your own level, and says so", async () => {
      const page = await open();
      page.chooseProject("prj_search");
      page.level.value = "write";

      expect(await page.submit()).toBe(false);
      expect(page.error.value).toBe(
        "You can give up to Read here, your own level.",
      );
      expect(accessApi.setGrant).not.toHaveBeenCalled();
    });

    it("gives your agent up to your own level", async () => {
      const page = await open();
      page.chooseProject("prj_search");
      page.level.value = "read";
      expect(await page.submit()).toBe(true);
      expect(accessApi.setGrant).toHaveBeenCalledWith({
        principalType: "agent",
        principalId: "usr_bot",
        scopeType: "project",
        scope: "prj_search",
        level: "read",
      });
    });

    it("caps environments at the lowest level you hold among those chosen", async () => {
      const page = await open();
      page.chooseProject("prj_pay");
      page.where.value = "environment";
      page.toggleEnvironment("env_staging", true);
      await settle();
      expect(page.ownerCap.value).toBe("write");

      page.toggleEnvironment("env_qa", true);
      await settle();
      expect(page.ownerCap.value).toBe("read");
      expect(page.level.value).toBe("read");
    });

    it("keeps to projects you manage for an agent someone else owns", async () => {
      vi.mocked(agentsApi.fetchAgent).mockResolvedValue(
        agentFixture({ ownerId: "usr_lead", ownerEmail: "lead@dopbase.com" }),
      );
      const page = await open();

      expect(page.forOwnAgent.value).toBe(false);
      expect(page.manageable.value).toEqual([]);
    });

    it("caps by your highest environment until you choose some, then by the lowest chosen", async () => {
      vi.mocked(projectsApi.listProjects).mockResolvedValueOnce([
        project({ level: undefined }),
      ]);
      vi.mocked(environmentsApi.listEnvironments).mockResolvedValueOnce([
        environment({ level: "write" }),
        environment({ id: "env_qa", name: "qa", level: "read" }),
        environment({ id: "env_zz", name: "zz", level: undefined }),
      ]);
      const page = await open();
      expect(page.project.value?.name).toBe("payments");
      page.where.value = "environment";
      expect(page.ownerCap.value).toBe("write");
      page.toggleEnvironment("env_zz", true);
      expect(page.ownerCap.value).toBe("none");
    });

    it("keeps to projects you manage when your role can't run agents", async () => {
      signInAs(["tokens.personal"], { adminId: "usr_maya", role: "member" });
      const page = await open();

      expect(page.forOwnAgent.value).toBe(false);
      expect(page.manageable.value).toEqual([]);
    });
  });

  it("starts from a level the role allows, and keeps to it across scopes", async () => {
    vi.mocked(accessApi.fetchUserAccess).mockResolvedValueOnce(
      accessFixture({ maxLevel: "metadata", grants: [] }),
    );
    const page = await open();
    expect(page.level.value).toBe("metadata");
    page.chooseProject("prj_pay");
    page.where.value = "environment";
    await settle();
    expect(page.level.value).toBe("metadata");
    page.where.value = "project";
    await settle();
    expect(page.level.value).toBe("metadata");
    expect(await page.submit()).toBe(true);
    expect(accessApi.setGrant).toHaveBeenCalledWith(
      expect.objectContaining({ level: "metadata" }),
    );
  });

  it("says so when every grant saved but the page couldn't go back", async () => {
    push.mockRejectedValueOnce(new Error("guard"));
    const page = await open();
    page.chooseProject("prj_pay");
    expect(await page.submit()).toBe(true);
    expect(accessApi.setGrant).toHaveBeenCalledOnce();
    expect(page.error.value).toBe(
      "Access given, but this page couldn't go back. Open their Access tab to see it.",
    );
    expect(page.saving.value).toBe(false);
  });

  it("gives a group access as a group, without a role cap", async () => {
    route.name = "group-access-give";
    route.params = { groupId: "grp_backend" };
    vi.mocked(accessApi.fetchGroup).mockResolvedValueOnce(groupDetailFixture());
    const page = await open();
    expect(page.principal.value).toEqual({
      type: "group",
      id: "grp_backend",
      label: "Backend",
    });
    page.chooseProject("prj_pay");
    page.level.value = "project_manager";
    expect(page.summary.value).toMatch(/^Everyone in Backend will be able to/);
    await page.submit();
    expect(accessApi.setGrant).toHaveBeenCalledWith(
      expect.objectContaining({
        principalType: "group",
        level: "project_manager",
      }),
    );
    expect(push).toHaveBeenCalledWith({
      name: "group-access",
      params: { groupId: "grp_backend" },
    });
  });

  it("asks for a project before saving", async () => {
    const page = await open();
    expect(await page.submit()).toBe(false);
    expect(page.error.value).toBe("Choose a project.");
  });

  it("says when their access won't load", async () => {
    vi.mocked(accessApi.fetchUserAccess).mockRejectedValueOnce(new Error(""));
    const page = await open();
    expect(page.loadError.value).toBe("Could not load their access.");
  });

  it.each([
    [
      "user-access-give",
      { userId: "usr_maya" },
      ["Users", { name: "users" }],
      [
        "maya@dopbase.com",
        { name: "user-access", params: { userId: "usr_maya" } },
      ],
    ],
    [
      "agent-access-give",
      { agentId: "usr_bot" },
      ["AI agents", { name: "agents" }],
      ["review-bot", { name: "agent", params: { agentId: "usr_bot" } }],
    ],
    [
      "group-access-give",
      { groupId: "grp_backend" },
      ["Groups", { name: "groups" }],
      ["Backend", { name: "group-access", params: { groupId: "grp_backend" } }],
    ],
  ] as const)(
    "from %s, the breadcrumb starts at the list and links back",
    async (name, params, [listLabel, listTo], [label, to]) => {
      route.name = name;
      route.params = { ...params };
      vi.mocked(accessApi.fetchGroup).mockResolvedValueOnce(
        groupDetailFixture(),
      );
      const page = await open();
      expect(page.breadcrumbs.value).toEqual([
        { label: listLabel, to: listTo },
        { label, to },
      ]);
    },
  );

  it("keeps the breadcrumb to the list while their name loads", async () => {
    vi.mocked(accessApi.fetchUserAccess).mockReturnValueOnce(
      new Promise(() => {}),
    );
    const page = await open();
    expect(page.breadcrumbs.value).toEqual([
      { label: "Users", to: { name: "users" } },
    ]);
  });

  it("says how far it got when one grant is refused", async () => {
    vi.mocked(accessApi.setGrant)
      .mockResolvedValueOnce(grantFixture())
      .mockRejectedValueOnce(
        new ApiError(403, {
          ACCESS_EXCEEDS_YOURS: "You can't give more access than you have.",
        }),
      );
    const page = await open();
    page.chooseProject("prj_pay");
    page.where.value = "environment";
    page.toggleEnvironment("env_qa", true);
    page.toggleEnvironment("env_staging", true);
    expect(await page.submit()).toBe(false);
    expect(page.error.value).toBe(
      "Saved 1 of 2. payments / staging failed: You can't give more access than you have.",
    );
    expect(page.saving.value).toBe(false);
    expect(push).not.toHaveBeenCalled();
  });
});

describe("useGiveAccessController from a project", () => {
  beforeEach(() => {
    route.name = "project-access-give";
    route.params = { projectRef: "payments" };
    signInAs(["users.view", "groups.manage", "agents.manage"]);
    vi.mocked(accessApi.fetchProjectAccess).mockResolvedValue({
      project: project({}),
      environments: [
        environment({}),
        environment({ id: "env_prod", name: "prod", protected: true }),
      ],
      grants: [
        grantFixture({ scopeId: "prj_pay", level: "write" }),
        prodGrant,
        grantFixture({
          id: "grt_bot",
          principalType: "agent",
          principalId: "usr_bot",
          principalLabel: "review-bot",
          scopeType: "environment",
          scopeId: "env_staging",
          scopeLabel: "payments/staging",
          level: "metadata",
        }),
      ],
    });
    vi.mocked(usersApi.fetchUsers).mockResolvedValue([
      root,
      lead,
      reader,
      maya,
    ]);
    vi.mocked(agentsApi.fetchAgents).mockResolvedValue([reviewBot]);
    vi.mocked(accessApi.fetchGroups).mockResolvedValue([
      groupSummaryFixture({ memberCount: 1 }),
    ]);
  });

  it("lists groups and people, but no AI agents, without agents.manage", async () => {
    signInAs(["users.view", "groups.manage"]);
    const page = await open();
    expect(page.principals.value.map((choice) => choice.label)).toEqual([
      "Backend",
      "maya@dopbase.com",
      "reader@dopbase.com",
    ]);
  });

  it("lists only AI agents with agents.manage but no users.view", async () => {
    signInAs(["agents.view_all", "agents.manage"]);
    const page = await open();
    expect(page.principals.value.map((choice) => choice.label)).toEqual([
      "review-bot",
    ]);
  });

  it("takes the project from the route without listing projects", async () => {
    const page = await open();
    expect(projectsApi.listProjects).not.toHaveBeenCalled();
    expect(page.project.value?.id).toBe("prj_pay");
  });

  it("lists groups, people, then AI agents with what they hold here, never root or you", async () => {
    const page = await open();
    expect(
      page.principals.value.map((choice) => [
        choice.label,
        choice.group,
        principalMeta(choice),
      ]),
    ).toEqual([
      ["Backend", "groups", "1 member"],
      ["maya@dopbase.com", "people", "Member · has Write now"],
      ["reader@dopbase.com", "people", "Viewer"],
      ["review-bot", "agents", "AI agent · has 1 environment"],
    ]);
  });

  it("filters who gets access by name", async () => {
    const page = await open();
    page.principalFilter.value = "REV";
    expect(page.visiblePrincipals.value.map((c) => c.label)).toEqual([
      "review-bot",
    ]);
  });

  it("lists nobody without the capabilities to see users and groups", async () => {
    signInAs([]);
    const page = await open();
    expect(usersApi.fetchUsers).not.toHaveBeenCalled();
    expect(agentsApi.fetchAgents).not.toHaveBeenCalled();
    expect(accessApi.fetchGroups).not.toHaveBeenCalled();
    expect(page.principals.value).toEqual([]);
  });

  it("asks who gets access before saving", async () => {
    const page = await open();
    expect(await page.submit()).toBe(false);
    expect(page.error.value).toBe("Choose who gets access.");
    expect(accessApi.setGrant).not.toHaveBeenCalled();
  });

  it("caps levels at the chosen person's role", async () => {
    vi.mocked(accessApi.fetchUserAccess).mockResolvedValueOnce(
      accessFixture({ maxLevel: "manage" }),
    );
    const page = await open();
    await page.choosePrincipal("user:usr_maya");
    const disabled = (level: string) =>
      page.levels.value.find((choice) => choice.level === level)?.disabled;
    expect(disabled("manage")).toBe(false);
    expect(disabled("project_manager")).toBe(true);
  });

  it("says what each environment grant replaces for the chosen person", async () => {
    const page = await open();
    await page.choosePrincipal("user:usr_maya");
    page.where.value = "environment";
    page.toggleEnvironment("env_prod", true);
    page.toggleEnvironment("env_staging", true);
    expect(
      page.planned.value.map((grant) => [grant.label, grant.replaces]),
    ).toEqual([
      ["payments / prod", "metadata"],
      ["payments / staging", null],
    ]);
  });

  it("gives the chosen person access and goes back to the project", async () => {
    const page = await open();
    await page.choosePrincipal("user:usr_maya");
    page.where.value = "environment";
    page.toggleEnvironment("env_prod", true);
    page.level.value = "read";
    expect(await page.submit()).toBe(true);
    expect(accessApi.setGrant).toHaveBeenCalledWith({
      principalType: "user",
      principalId: "usr_maya",
      scopeType: "environment",
      scope: "env_prod",
      level: "read",
    });
    expect(push).toHaveBeenCalledWith({
      name: "project-access",
      params: { projectRef: "payments" },
    });
  });

  it("has the Access tab read the project's access fresh after saving", async () => {
    const page = await open();
    await page.choosePrincipal("user:usr_maya");
    page.level.value = "read";
    expect(await page.submit()).toBe(true);
    expect(
      useQueryCache()
        .getEntries({ key: keys.access.project("payments") })
        .every((entry) => entry.stale),
    ).toBe(true);
  });

  it("keeps the last pick when an earlier role loads late", async () => {
    let finishMaya: (value: accessApi.UserAccess) => void = () => {};
    vi.mocked(accessApi.fetchUserAccess).mockImplementationOnce(
      () => new Promise((resolve) => (finishMaya = resolve)),
    );
    vi.mocked(agentsApi.fetchAgentAccess).mockResolvedValueOnce(
      accessFixture({ userId: "usr_bot", maxLevel: "read" }),
    );
    const page = await open();
    const first = page.choosePrincipal("user:usr_maya");
    await page.choosePrincipal("agent:usr_bot");
    finishMaya(accessFixture({ maxLevel: "manage" }));
    await first;
    expect(agentsApi.fetchAgentAccess).toHaveBeenCalledWith(
      "usr_bot",
      expect.any(AbortSignal),
    );
    expect(page.principal.value).toEqual({
      type: "agent",
      id: "usr_bot",
      label: "review-bot",
      maxLevel: "read",
    });
  });

  it("gives a group access without loading a role", async () => {
    const page = await open();
    await page.choosePrincipal("group:grp_backend");
    expect(accessApi.fetchUserAccess).not.toHaveBeenCalled();
    expect(agentsApi.fetchAgentAccess).not.toHaveBeenCalled();
    page.level.value = "project_manager";
    expect(page.summary.value).toBe(
      "Everyone in Backend will be able to manage, and give others access to, all of payments.",
    );
  });

  it("starts the breadcrumb at Projects and links back to the Access tab", async () => {
    const page = await open();
    expect(page.breadcrumbs.value).toEqual([
      { label: "Projects", to: { name: "projects" } },
      {
        label: "payments",
        to: { name: "project-access", params: { projectRef: "payments" } },
      },
    ]);
  });

  it("says when the project's access won't load", async () => {
    vi.mocked(accessApi.fetchProjectAccess).mockRejectedValueOnce(
      new Error(""),
    );
    const page = await open();
    expect(page.loadError.value).toBe(
      "Could not load who has access to this project.",
    );
  });

  it("keeps the chosen person while the same pick repeats", async () => {
    const page = await open();
    await page.choosePrincipal("user:usr_maya");

    const again = page.choosePrincipal("user:usr_maya");

    expect(page.principal.value?.id).toBe("usr_maya");
    await again;
  });

  it("chooses nobody for a pick that isn't in the list", async () => {
    const page = await open();
    await page.choosePrincipal("group:grp_backend");

    await page.choosePrincipal("user:usr_gone");

    expect(page.principal.value).toBeNull();
  });

  it("says when a person's role won't load", async () => {
    vi.mocked(accessApi.fetchUserAccess).mockRejectedValueOnce(new Error(""));
    const page = await open();

    await page.choosePrincipal("user:usr_maya");

    expect(page.error.value).toBe("Could not load their role.");
  });

  it("loads the role again when the same person is picked after it failed", async () => {
    vi.mocked(accessApi.fetchUserAccess).mockRejectedValueOnce(new Error(""));
    const page = await open();
    await page.choosePrincipal("user:usr_maya");

    await page.choosePrincipal("user:usr_maya");

    expect(page.principal.value?.id).toBe("usr_maya");
    expect(page.error.value).toBeNull();
  });

  it("lists nobody from lists that fail to load", async () => {
    vi.mocked(usersApi.fetchUsers).mockRejectedValueOnce(new Error(""));
    vi.mocked(agentsApi.fetchAgents).mockRejectedValueOnce(new Error(""));
    vi.mocked(accessApi.fetchGroups).mockRejectedValueOnce(new Error(""));
    const page = await open();
    expect(page.loadError.value).toBeNull();
    expect(page.principals.value).toEqual([]);
  });

  it("lists only your own AI agents without agents.manage", async () => {
    signInAs(["users.view", "agents.view"]);
    vi.mocked(usersApi.fetchUsers).mockResolvedValueOnce([
      userFixture({ id: "usr_x", email: "x@dopbase.com", roleName: undefined }),
    ]);
    vi.mocked(agentsApi.fetchAgents).mockResolvedValueOnce([
      reviewBot,
      agentFixture({ id: "agt_lead", name: "lead-bot", ownerId: "usr_lead" }),
    ]);
    vi.mocked(accessApi.fetchGroups).mockResolvedValueOnce([
      groupSummaryFixture({ memberCount: 2 }),
    ]);
    const page = await open();
    expect(
      page.principals.value.map((choice) => [choice.label, choice.detail]),
    ).toEqual([
      ["Backend", "2 members"],
      ["x@dopbase.com", ""],
      ["lead-bot", "AI agent"],
    ]);
  });

  it("drops a role error once a later pick wins", async () => {
    let failMaya: (cause: Error) => void = () => {};
    vi.mocked(accessApi.fetchUserAccess).mockImplementationOnce(
      () => new Promise((_, reject) => (failMaya = reject)),
    );
    const page = await open();
    const first = page.choosePrincipal("user:usr_maya");
    await page.choosePrincipal("group:grp_backend");
    failMaya(new Error("late"));
    await first;
    expect(page.error.value).toBeNull();
    expect(page.principal.value?.type).toBe("group");
  });

  it("keeps the breadcrumb at Projects while the project loads", async () => {
    vi.mocked(accessApi.fetchProjectAccess).mockReturnValueOnce(
      new Promise(() => {}),
    );
    const page = await open();
    expect(page.breadcrumbs.value).toEqual([
      { label: "Projects", to: { name: "projects" } },
    ]);
  });

  /** Picks the Backend group for prod and staging at Read. */
  async function planTwoGrants() {
    const page = await open();
    await page.choosePrincipal("group:grp_backend");
    page.where.value = "environment";
    page.toggleEnvironment("env_prod", true);
    page.toggleEnvironment("env_staging", true);
    page.level.value = "read";
    return page;
  }

  it("reloads the project after a partial save", async () => {
    vi.mocked(accessApi.setGrant)
      .mockResolvedValueOnce(grantFixture())
      .mockRejectedValueOnce(new Error("nope"));
    const page = await planTwoGrants();

    expect(await page.submit()).toBe(false);

    expect(page.error.value).toMatch(/^Saved 1 of 2\./);
    expect(accessApi.fetchProjectAccess).toHaveBeenCalledTimes(2);
  });

  it("says where to look when access is given but the page can't go back", async () => {
    push.mockRejectedValueOnce(new Error("guard"));
    const page = await planTwoGrants();

    expect(await page.submit()).toBe(true);

    expect(page.error.value).toContain("Open the project's Access tab");
  });
});

describe("useGiveAccessController edge cases", () => {
  it("says when the group won't load", async () => {
    route.name = "group-access-give";
    route.params = { groupId: "grp_backend" };
    vi.mocked(accessApi.fetchGroup)
      .mockReset()
      .mockRejectedValue(new Error(""));
    const page = await open();
    await settle();
    expect(page.loadError.value).toBe("Could not load the group.");
  });

  it("keeps the chosen environments when the same project is picked again", async () => {
    const page = await open();
    page.chooseProject("prj_pay");
    page.where.value = "environment";
    page.toggleEnvironment("env_qa", true);
    page.chooseProject("prj_pay");
    expect(page.environmentIds.value).toEqual(["env_qa"]);
  });

  it("counts several environment grants in plural", () => {
    expect(
      principalMeta({
        type: "agent",
        id: "usr_bot",
        label: "review-bot",
        group: "agents",
        detail: "AI agent",
        current: null,
        environmentGrants: 2,
      }),
    ).toBe("AI agent · has 2 environments");
  });

  it("shows only the group's own grants on its page", async () => {
    route.name = "group-access-give";
    route.params = { groupId: "grp_backend" };
    vi.mocked(accessApi.fetchGroup).mockResolvedValueOnce(
      groupDetailFixture({
        grants: [
          grantFixture({
            principalType: "group",
            principalId: "grp_backend",
            scopeId: "prj_data",
            projectId: "prj_data",
          }),
          grantFixture({ principalType: "group", principalId: "grp_other" }),
          grantFixture(),
        ],
      }),
    );
    const page = await open();
    expect(
      page.manageable.value.map((choice) => [
        choice.project.name,
        choice.current,
      ]),
    ).toEqual([
      ["data", "write"],
      ["payments", null],
    ]);
  });

  it("offers a project whose level is unknown as one you manage", async () => {
    vi.mocked(projectsApi.listProjects).mockResolvedValueOnce([
      project({ level: undefined }),
    ]);
    const page = await open();
    expect(page.project.value?.name).toBe("payments");
  });

  it("keeps the level when the role allows none, and has no summary yet", async () => {
    vi.mocked(accessApi.fetchUserAccess).mockResolvedValueOnce(
      accessFixture({ maxLevel: "none", grants: [] }),
    );
    const page = await open();
    expect(page.level.value).toBe("read");
    expect(page.summary.value).toBe("");
  });

  it("names several protected environments together", async () => {
    vi.mocked(environmentsApi.listEnvironments).mockResolvedValueOnce([
      environment({ id: "env_prod", name: "prod", protected: true }),
      environment({ id: "env_dr", name: "dr", protected: true }),
    ]);
    const page = await open();
    page.chooseProject("prj_pay");
    page.level.value = "read";
    expect(page.protectedNote.value).toBe(
      "dr and prod are protected, so this grant doesn't reach them. Give access to each one on its own.",
    );
  });

  it("says why when the first grant is refused, without reloading", async () => {
    vi.mocked(accessApi.setGrant).mockRejectedValueOnce(new Error("nope"));
    const page = await open();
    page.chooseProject("prj_pay");
    expect(await page.submit()).toBe(false);
    expect(page.error.value).toBe("nope");
    expect(accessApi.fetchUserAccess).toHaveBeenCalledOnce();
  });
});
