import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ENVIRONMENT_PREVIEW,
  useProjectsController,
} from "./Projects.controller";
import * as projectsApi from "~/services/projects.api";
import * as environmentsApi from "~/services/environments.api";
import * as workspacesApi from "~/services/workspaces.api";
import * as secretsApi from "~/services/secrets.api";
import * as tokensApi from "~/services/tokens.api";
import * as authApi from "~/services/auth.api";
import type { Environment, Project } from "~/services";
import { mountController } from "~/tests/mount-controller";
import { settle } from "~/tests/people";

const { routerPush } = vi.hoisted(() => ({ routerPush: vi.fn() }));

vi.mock("vue-router", () => ({
  useRouter: () => ({ push: routerPush }),
}));

const { capabilities, viewer } = vi.hoisted(() => ({
  capabilities: new Set<string>(),
  viewer: { isRoot: false },
}));

vi.mock("~/stores/auth.store", () => ({
  useAuthStore: () => ({
    can: (...needed: string[]) => needed.some((cap) => capabilities.has(cap)),
    get isRoot() {
      return viewer.isRoot;
    },
    session: { email: "root@dopbase.com" },
  }),
}));

vi.mock("~/services/projects.api");
vi.mock("~/services/environments.api");
vi.mock("~/services/workspaces.api");
vi.mock("~/services/secrets.api");
vi.mock("~/services/tokens.api");
vi.mock("~/services/auth.api");

function project(id: string, name: string, extra: Partial<Project> = {}) {
  return { id, name, createdAt: "", updatedAt: "", ...extra };
}

function environment(
  id: string,
  name: string,
  owner: Project,
  extra: Partial<Environment> = {},
): Environment {
  return {
    id,
    projectId: owner.id,
    projectName: owner.name,
    name,
    createdAt: "",
    updatedAt: "2026-10-30T00:00:00Z",
    ...extra,
  };
}

const payments = project("prj_1", "payments", { level: "project_manager" });
const search = project("prj_2", "search", { level: "read" });

beforeEach(() => {
  vi.resetAllMocks();
  capabilities.clear();
  viewer.isRoot = false;
  vi.mocked(workspacesApi.listWorkspaces).mockResolvedValue([]);
  vi.mocked(projectsApi.listProjects).mockResolvedValue([payments, search]);
  vi.mocked(environmentsApi.listEnvironments).mockResolvedValue([
    environment("env_3", "staging", payments, { level: "write" }),
    environment("env_1", "prod", payments, {
      level: "metadata",
      protected: true,
    }),
    environment("env_2", "dev", payments, { level: "manage" }),
    environment("env_4", "dev", search, { level: "read" }),
  ]);
});

async function loaded() {
  const { controller } = mountController(useProjectsController);
  await vi.waitFor(() => expect(controller.projects.value).not.toBeNull());
  return controller;
}

describe("useProjectsController", () => {
  it("loads every project and environment in two requests", async () => {
    await loaded();

    expect(projectsApi.listProjects).toHaveBeenCalledTimes(1);
    expect(environmentsApi.listEnvironments).toHaveBeenCalledTimes(1);
    expect(vi.mocked(environmentsApi.listEnvironments).mock.calls[0]?.[0]).toBe(
      undefined,
    );
  });

  it("opens the first project and lists its environments A to Z", async () => {
    const c = await loaded();

    const [first, second] = c.rows.value;
    expect(first?.expanded).toBe(true);
    expect(first?.environmentCount).toBe(3);
    expect(first?.environments.map((row) => row.environment.name)).toEqual([
      "dev",
      "prod",
      "staging",
    ]);
    expect(second?.expanded).toBe(false);
    expect(second?.environments).toEqual([]);
    expect(second?.environmentCount).toBe(1);
  });

  it("opens and closes a project", async () => {
    const c = await loaded();

    c.toggleProject("prj_2");
    expect(c.rows.value[1]?.expanded).toBe(true);
    c.toggleProject("prj_2");
    expect(c.rows.value[1]?.expanded).toBe(false);
  });

  it("shows the viewer's level on each environment", async () => {
    const c = await loaded();

    expect(
      c.rows.value[0]!.environments.map((row) => row.meter?.label),
    ).toEqual(["Manage", "Names only", "Write"]);
  });

  it("offers an environment's menu only where you can manage it", async () => {
    const c = await loaded();

    expect(c.rows.value[0]!.environments.map((row) => row.canManage)).toEqual([
      true,
      false,
      false,
    ]);
  });

  it("offers a project's menu only to its project managers", async () => {
    const c = await loaded();

    expect(c.rows.value.map((row) => row.canManage)).toEqual([true, false]);
  });

  it("assumes full access when an older server sends no level", async () => {
    vi.mocked(projectsApi.listProjects).mockResolvedValue([
      project("prj_9", "legacy"),
    ]);
    vi.mocked(environmentsApi.listEnvironments).mockResolvedValue([
      environment("env_9", "dev", project("prj_9", "legacy")),
    ]);
    const c = await loaded();

    expect(c.rows.value[0]?.canManage).toBe(true);
    expect(c.rows.value[0]?.environments[0]?.canManage).toBe(true);
    expect(c.rows.value[0]?.environments[0]?.meter).toBeNull();
  });

  it(`lists ${ENVIRONMENT_PREVIEW} environments until Show all`, async () => {
    const big = project("prj_1", "payments");
    vi.mocked(projectsApi.listProjects).mockResolvedValue([big]);
    vi.mocked(environmentsApi.listEnvironments).mockResolvedValue(
      Array.from({ length: 9 }, (_, index) =>
        environment(`env_${index}`, `env-${index}`, big),
      ),
    );
    const c = await loaded();

    expect(c.rows.value[0]?.environments).toHaveLength(ENVIRONMENT_PREVIEW);
    expect(c.rows.value[0]?.hiddenCount).toBe(3);

    c.showAllEnvironments("prj_1");
    expect(c.rows.value[0]?.environments).toHaveLength(9);
    expect(c.rows.value[0]?.hiddenCount).toBe(0);
  });

  it("filters by environment name and opens the projects that match", async () => {
    const c = await loaded();

    c.filter.value = "DEV";

    expect(c.rows.value.map((row) => row.project.name)).toEqual([
      "payments",
      "search",
    ]);
    expect(c.rows.value.every((row) => row.expanded)).toBe(true);
    expect(
      c.rows.value[0]?.environments.map((row) => row.environment.name),
    ).toEqual(["dev"]);
  });

  it("lists every environment when the filter matches the project name", async () => {
    const c = await loaded();

    c.filter.value = "pay";

    expect(c.rows.value.map((row) => row.project.name)).toEqual(["payments"]);
    expect(c.rows.value[0]?.environments).toHaveLength(3);
  });

  it("returns nothing when no project or environment matches", async () => {
    const c = await loaded();

    c.filter.value = "billing";

    expect(c.rows.value).toEqual([]);
  });

  it("surfaces loading failures", async () => {
    vi.mocked(projectsApi.listProjects).mockRejectedValue(new Error("down"));
    const { controller: c } = mountController(useProjectsController);

    await vi.waitFor(() =>
      expect(c.loadError.value).toBe("Could not load projects."),
    );
  });

  it("lets only accounts with projects.create create projects", async () => {
    expect((await loaded()).canCreateProjects.value).toBe(false);
    capabilities.add("projects.create");
    expect((await loaded()).canCreateProjects.value).toBe(true);
  });

  it("shows root the setup checklist, with sign-in methods, until a project exists", async () => {
    viewer.isRoot = true;
    vi.mocked(projectsApi.listProjects).mockResolvedValue([]);
    vi.mocked(environmentsApi.listEnvironments).mockResolvedValue([]);
    const methods = {
      password: true,
      passwordForm: true,
      sso: null,
      cliBrowser: true,
    };
    vi.mocked(authApi.fetchAuthMethods).mockResolvedValue(methods);

    const c = await loaded();

    expect(c.showSetupChecklist.value).toBe(true);
    expect(c.accountEmail.value).toBe("root@dopbase.com");
    await vi.waitFor(() => expect(c.signInMethods.value).toEqual(methods));
  });

  it.each([
    ["an account that isn't root", false, []],
    ["root on a server with a project", true, [payments]],
  ] as const)(
    "keeps the setup checklist from %s",
    async (_, isRoot, projects) => {
      viewer.isRoot = isRoot;
      vi.mocked(projectsApi.listProjects).mockResolvedValue([...projects]);

      const c = await loaded();

      expect(c.showSetupChecklist.value).toBe(false);
      expect(authApi.fetchAuthMethods).not.toHaveBeenCalled();
    },
  );

  it("shows the cached tree with no request when you come back soon", async () => {
    const first = mountController(useProjectsController);
    await vi.waitFor(() =>
      expect(first.controller.projects.value).not.toBeNull(),
    );
    first.unmount();

    const again = mountController(useProjectsController);

    expect(again.controller.rows.value.map((row) => row.project.id)).toEqual([
      "prj_1",
      "prj_2",
    ]);
    await settle();
    expect(projectsApi.listProjects).toHaveBeenCalledTimes(1);
  });

  it("shows the cached tree at once when it is stale, then refreshes it", async () => {
    const first = mountController(useProjectsController);
    await vi.waitFor(() =>
      expect(first.controller.projects.value).not.toBeNull(),
    );
    first.unmount();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 60_000);
    try {
      const later = mountController(useProjectsController);

      expect(later.controller.rows.value.map((row) => row.project.id)).toEqual([
        "prj_1",
        "prj_2",
      ]);
      await vi.waitFor(() =>
        expect(projectsApi.listProjects).toHaveBeenCalledTimes(2),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens an environment by name", async () => {
    const c = await loaded();

    c.openEnvironment(c.rows.value[0]!.environments[1]!.environment);

    expect(routerPush).toHaveBeenCalledWith({
      name: "environment",
      params: { projectRef: "payments", environmentName: "prod" },
    });
  });
});

describe("useProjectsController dialogs", () => {
  it("creates a project, reloads the tree, then opens it", async () => {
    const billing = project("prj_3", "billing", { level: "project_manager" });
    vi.mocked(projectsApi.createProject).mockResolvedValue(billing);
    const c = await loaded();
    c.nameDialog.value = { kind: "new-project" };
    // The project page finds the project in the cached list, so the list
    // must have it before the page opens.
    vi.mocked(projectsApi.listProjects).mockResolvedValue([
      payments,
      search,
      billing,
    ]);
    let listedBeforeOpening = 0;
    routerPush.mockImplementation(() => {
      listedBeforeOpening = vi.mocked(projectsApi.listProjects).mock.calls
        .length;
    });

    await c.submitName("billing");

    expect(projectsApi.createProject).toHaveBeenCalledWith("billing");
    expect(listedBeforeOpening).toBe(2);
    expect(routerPush).toHaveBeenCalledWith({
      name: "project",
      params: { projectRef: "billing" },
    });
  });

  it("creates an environment in its project and opens it", async () => {
    vi.mocked(environmentsApi.createEnvironment).mockResolvedValue(
      environment("env_5", "qa", search),
    );
    const c = await loaded();
    c.nameDialog.value = { kind: "new-environment", project: search };

    await c.submitName("qa");

    expect(environmentsApi.createEnvironment).toHaveBeenCalledWith(
      "prj_2",
      "qa",
    );
    expect(environmentsApi.listEnvironments).toHaveBeenCalledTimes(2);
    expect(routerPush).toHaveBeenCalledWith({
      name: "environment",
      params: { projectRef: "search", environmentName: "qa" },
    });
  });

  it("renames a project and reloads the tree", async () => {
    vi.mocked(projectsApi.renameProject).mockResolvedValue(
      project("prj_2", "search-api"),
    );
    const c = await loaded();
    c.nameDialog.value = { kind: "rename-project", project: search };

    await c.submitName("search-api");

    expect(projectsApi.renameProject).toHaveBeenCalledWith(
      "prj_2",
      "search-api",
    );
    expect(projectsApi.listProjects).toHaveBeenCalledTimes(2);
  });

  it("lets the dialog show a failed rename", async () => {
    vi.mocked(environmentsApi.renameEnvironment).mockRejectedValue(
      new Error("taken"),
    );
    const c = await loaded();
    c.nameDialog.value = {
      kind: "rename-environment",
      environment: environment("env_2", "dev", payments),
    };

    await expect(c.submitName("prod")).rejects.toThrow("taken");
  });

  it("previews what deleting an environment removes", async () => {
    vi.mocked(secretsApi.listSecrets).mockResolvedValue([
      { key: "A", version: 1, createdAt: "", updatedAt: "" },
    ]);
    vi.mocked(tokensApi.listTokens).mockResolvedValue([]);
    const c = await loaded();

    await c.startDelete({
      kind: "environment",
      environment: environment("env_2", "dev", payments),
    });

    expect(c.deleteCounts.value).toEqual([
      { label: "secrets", count: 1 },
      { label: "runner tokens", count: 0 },
    ]);
  });

  it("deletes an environment, closes the dialog and reloads the tree", async () => {
    vi.mocked(secretsApi.listSecrets).mockResolvedValue([]);
    vi.mocked(tokensApi.listTokens).mockResolvedValue([]);
    vi.mocked(environmentsApi.deleteEnvironment).mockResolvedValue({
      projects: 0,
      environments: 1,
      secrets: 1,
      tokens: 0,
    });
    const c = await loaded();
    await c.startDelete({
      kind: "environment",
      environment: environment("env_2", "dev", payments),
    });

    await c.confirmDelete();

    expect(environmentsApi.deleteEnvironment).toHaveBeenCalledWith("env_2");
    expect(c.deleting.value).toBeNull();
    expect(projectsApi.listProjects).toHaveBeenCalledTimes(2);
  });

  it("keeps the delete dialog open with an error when deleting fails", async () => {
    vi.mocked(projectsApi.deleteProject).mockRejectedValue(new Error("no"));
    const c = await loaded();

    await c.startDelete({ kind: "project", project: search });
    await c.confirmDelete();

    expect(c.deleting.value).toEqual({ kind: "project", project: search });
    expect(c.deleteError.value).toBe("The project could not be deleted.");
  });
});

describe("useProjectsController edges", () => {
  it("reloads both lists on Try again", async () => {
    const c = await loaded();

    await c.load();

    expect(projectsApi.listProjects).toHaveBeenCalledTimes(2);
    expect(environmentsApi.listEnvironments).toHaveBeenCalledTimes(2);
  });

  it("opens a project's access page", async () => {
    const c = await loaded();

    c.openProjectAccess(search);

    expect(routerPush).toHaveBeenCalledWith({
      name: "project-access",
      params: { projectRef: "search" },
    });
  });

  it.each([
    ["new-project", /project/i, ""],
    ["rename-project", /rename/i, "search"],
    ["new-environment", /environment in search/, ""],
    ["rename-environment", /rename/i, "dev"],
  ] as const)(
    "words the %s dialog for its target",
    async (kind, title, initialName) => {
      const c = await loaded();
      const dialogs = {
        "new-project": { kind: "new-project" },
        "rename-project": { kind: "rename-project", project: search },
        "new-environment": { kind: "new-environment", project: search },
        "rename-environment": {
          kind: "rename-environment",
          environment: environment("env_2", "dev", payments),
        },
      } as const;

      c.nameDialog.value = dialogs[kind];

      expect(c.nameDialogCopy.value.title).toMatch(title);
      expect(c.nameDialogCopy.value.initialName).toBe(initialName);
    },
  );

  it("sends nothing when a name is submitted with no dialog open", async () => {
    vi.mocked(projectsApi.createProject).mockResolvedValue(
      project("prj_3", "ignored"),
    );
    const c = await loaded();

    await c.submitName("ignored");

    expect(projectsApi.createProject).not.toHaveBeenCalled();
    expect(projectsApi.renameProject).not.toHaveBeenCalled();
    expect(environmentsApi.createEnvironment).not.toHaveBeenCalled();
    expect(environmentsApi.renameEnvironment).not.toHaveBeenCalled();
  });

  it("renames an environment and reloads the tree", async () => {
    vi.mocked(environmentsApi.renameEnvironment).mockResolvedValue(
      environment("env_2", "develop", payments),
    );
    const c = await loaded();
    c.nameDialog.value = {
      kind: "rename-environment",
      environment: environment("env_2", "dev", payments),
    };

    await c.submitName("develop");

    expect(environmentsApi.renameEnvironment).toHaveBeenCalledWith(
      "env_2",
      "develop",
    );
    expect(projectsApi.listProjects).toHaveBeenCalledTimes(2);
  });

  it("keeps the delete preview empty when counting fails", async () => {
    vi.mocked(secretsApi.listSecrets).mockRejectedValue(new Error("down"));
    vi.mocked(tokensApi.listTokens).mockResolvedValue([]);
    const c = await loaded();

    await c.startDelete({
      kind: "environment",
      environment: environment("env_2", "dev", payments),
    });

    expect(c.deleteCounts.value).toEqual([]);
    expect(c.deleting.value).toEqual({
      kind: "environment",
      environment: environment("env_2", "dev", payments),
    });
  });

  it("drops a delete preview that arrives after the dialog closed", async () => {
    vi.mocked(secretsApi.listSecrets).mockResolvedValue([]);
    vi.mocked(tokensApi.listTokens).mockResolvedValue([]);
    const c = await loaded();

    const pending = c.startDelete({
      kind: "environment",
      environment: environment("env_2", "dev", payments),
    });
    c.cancelDelete();
    await pending;

    expect(c.deleting.value).toBeNull();
    expect(c.deleteCounts.value).toEqual([]);
  });

  it("deletes nothing when confirmed with no dialog open", async () => {
    const c = await loaded();

    expect(await c.confirmDelete()).toBeNull();
    expect(projectsApi.deleteProject).not.toHaveBeenCalled();
    expect(environmentsApi.deleteEnvironment).not.toHaveBeenCalled();
  });

  it("deletes a project and drops it from the tree", async () => {
    vi.mocked(projectsApi.deleteProject).mockResolvedValue({
      projects: 1,
      environments: 0,
      secrets: 0,
      tokens: 0,
    });
    const c = await loaded();
    // The reload never answers, so only the cache drop can remove the row.
    vi.mocked(projectsApi.listProjects).mockReturnValue(new Promise(() => {}));
    await c.startDelete({ kind: "project", project: search });

    void c.confirmDelete();

    await vi.waitFor(() =>
      expect(c.rows.value.map((row) => row.project.id)).toEqual(["prj_1"]),
    );
    expect(projectsApi.deleteProject).toHaveBeenCalledWith("prj_2");
    expect(c.deleting.value).toBeNull();
  });

  it("names the environment in a failed environment delete", async () => {
    vi.mocked(environmentsApi.deleteEnvironment).mockRejectedValue(
      new Error("no"),
    );
    const c = await loaded();
    await c.startDelete({
      kind: "environment",
      environment: environment("env_4", "dev", search),
    });

    await c.confirmDelete();

    expect(c.deleteError.value).toBe("The environment could not be deleted.");
  });

  it("sorts projects by workspace name before project name and filters by workspace", async () => {
    const blipsuOps = project("prj_b_ops", "ops", { workspaceName: "blipsu" });
    const piarumOps = project("prj_p_ops", "ops", { workspaceName: "piarum" });
    const blipsuSite = project("prj_b_site", "site", {
      workspaceName: "blipsu",
    });
    const piarumAdmin = project("prj_p_admin", "admin", {
      workspaceName: "piarum",
    });
    vi.mocked(projectsApi.listProjects).mockResolvedValue([
      piarumAdmin,
      blipsuOps,
      piarumOps,
      blipsuSite,
    ]);
    vi.mocked(environmentsApi.listEnvironments).mockResolvedValue([]);

    const c = await loaded();

    expect(
      c.rows.value.map(
        (row) => `${row.project.workspaceName}/${row.project.name}`,
      ),
    ).toEqual(["blipsu/ops", "blipsu/site", "piarum/admin", "piarum/ops"]);
    expect(c.rows.value[0]?.expanded).toBe(true);

    c.filter.value = "piarum";
    expect(
      c.rows.value.map(
        (row) => `${row.project.workspaceName}/${row.project.name}`,
      ),
    ).toEqual(["piarum/admin", "piarum/ops"]);
  });

  it("groups rows by workspace with unscoped last and toggles workspace headers", async () => {
    const unscoped = project("prj_u", "legacy");
    const blipsuOps = project("prj_b_ops", "ops", {
      workspaceId: "wsp_blipsu",
      workspaceName: "blipsu",
    });
    const piarumAdmin = project("prj_p_admin", "admin", {
      workspaceName: "piarum",
    });
    vi.mocked(workspacesApi.listWorkspaces).mockResolvedValue([
      {
        id: "wsp_blipsu",
        name: "blipsu",
        rootPath: "/srv/blipsu",
        createdAt: "",
        updatedAt: "",
      },
      {
        id: "wsp_piarum",
        name: "piarum",
        rootPath: "/srv/piarum",
        createdAt: "",
        updatedAt: "",
      },
    ]);
    vi.mocked(projectsApi.listProjects).mockResolvedValue([
      unscoped,
      piarumAdmin,
      blipsuOps,
    ]);
    vi.mocked(environmentsApi.listEnvironments).mockResolvedValue([]);

    const c = await loaded();

    expect(c.showWorkspaceHeaders.value).toBe(true);
    expect(c.workspaceGroups.value.map((group) => group.key)).toEqual([
      "ws:blipsu",
      "ws:piarum",
      "unscoped",
    ]);
    expect(c.workspaceGroups.value[0]?.workspaceId).toBe("wsp_blipsu");
    expect(c.workspaceGroups.value[1]?.workspaceId).toBe("wsp_piarum");
    expect(c.workspaceGroups.value[2]?.workspaceId).toBeNull();
  });

  it("creates a project inside a workspace and navigates to ws-project", async () => {
    const piarumWs = {
      id: "wsp_piarum",
      name: "piarum",
      rootPath: "/srv/piarum",
      createdAt: "",
      updatedAt: "",
    };
    const api = project("prj_api", "api", {
      workspaceId: "wsp_piarum",
      workspaceName: "piarum",
      level: "project_manager",
    });
    vi.mocked(workspacesApi.listWorkspaces).mockResolvedValue([piarumWs]);
    vi.mocked(projectsApi.createProject).mockResolvedValue(api);

    const c = await loaded();
    await vi.waitFor(() => expect(c.workspaces.value).toHaveLength(1));

    c.nameDialog.value = { kind: "new-project", workspaceId: "wsp_piarum" };
    expect(c.nameDialogCopy.value.initialWorkspaceId).toBe("wsp_piarum");
    expect(c.nameDialogCopy.value.workspaceOptions).toEqual([
      { value: "", label: "No workspace" },
      { value: "wsp_piarum", label: "piarum" },
    ]);

    await c.submitName("api", "wsp_piarum");

    expect(projectsApi.createProject).toHaveBeenCalledWith("api", {
      workspaceId: "wsp_piarum",
    });
    expect(routerPush).toHaveBeenCalledWith({
      name: "ws-project",
      params: { workspaceSlug: "piarum", projectRef: "api" },
    });
  });

  it("keeps loading projects when listWorkspaces fails", async () => {
    vi.mocked(workspacesApi.listWorkspaces).mockRejectedValue(new Error("403"));
    const c = await loaded();

    expect(c.loadError.value).toBeNull();
    expect(c.rows.value.map((row) => row.project.id)).toEqual([
      "prj_1",
      "prj_2",
    ]);
    expect(c.showWorkspaceHeaders.value).toBe(false);
  });
});
