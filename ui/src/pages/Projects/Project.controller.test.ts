import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import * as projectsApi from "~/services/projects.api";
import * as environmentsApi from "~/services/environments.api";
import type { Environment } from "~/services";
import { mountController } from "~/tests/mount-controller";
import { forgetQueries } from "~/tests/pinia";

const { route, push, replace } = await vi.hoisted(async () => {
  const { reactive } = await import("vue");
  return {
    route: reactive({
      name: "environment" as string,
      params: {} as Record<string, string>,
    }),
    push: vi.fn(),
    replace: vi.fn(),
  };
});

vi.mock("vue-router", () => ({
  useRoute: () => route,
  useRouter: () => ({ push, replace }),
}));
const { capabilities } = vi.hoisted(() => ({
  capabilities: new Set<string>(),
}));
vi.mock("~/stores/auth.store", () => ({
  useAuthStore: () => ({
    can: (...needed: string[]) => needed.some((cap) => capabilities.has(cap)),
  }),
}));

vi.mock("~/services/projects.api");
vi.mock("~/services/environments.api");

const payments = {
  id: "prj_1",
  name: "payments",
  level: "write" as const,
  createdAt: "",
  updatedAt: "",
};

function environment(
  id: string,
  name: string,
  extra: Partial<Environment> = {},
): Environment {
  return {
    id,
    projectId: "prj_1",
    projectName: "payments",
    name,
    createdAt: "",
    updatedAt: "",
    ...extra,
  };
}

const dev = environment("env_1", "dev", { level: "manage" });
const prod = environment("env_2", "prod", {
  level: "read",
  protected: true,
});

function at(name: string, params: Record<string, string>): void {
  route.name = name;
  route.params = params;
}

async function loaded() {
  const { controller } = mountController(useProjectController);
  await vi.waitFor(() => expect(controller.environments.value).not.toBeNull());
  await vi.waitFor(() => expect(controller.projects.value).not.toBeNull());
  return controller;
}

let useProjectController: typeof import("./Project.controller").useProjectController;

beforeEach(async () => {
  // The controller remembers the last environment per project at module
  // level; a fresh copy of the module keeps one test's visits out of the next.
  vi.resetModules();
  ({ useProjectController } = await import("./Project.controller"));
  vi.resetAllMocks();
  capabilities.clear();
  at("environment", { projectRef: "payments", environmentName: "dev" });
  vi.mocked(projectsApi.listProjects).mockResolvedValue([payments]);
  vi.mocked(environmentsApi.listEnvironments).mockResolvedValue([dev, prod]);
});

describe("useProjectController", () => {
  it("resolves the environment named in the address", async () => {
    const c = await loaded();

    expect(environmentsApi.listEnvironments).toHaveBeenCalledWith(
      "payments",
      expect.any(AbortSignal),
    );
    expect(c.environment.value?.id).toBe("env_1");
  });

  it("shows your level on the open environment", async () => {
    const c = await loaded();

    expect(c.meter.value).toEqual({ label: "Manage", filled: 4, strong: true });
  });

  it("opens the first environment when the address names none", async () => {
    at("project", { projectRef: "payments" });
    await loaded();

    expect(replace).toHaveBeenCalledWith({
      name: "environment",
      params: { projectRef: "payments", environmentName: "dev" },
    });
  });

  it("says when the named environment isn't there", async () => {
    at("environment", { projectRef: "payments", environmentName: "qa" });
    const c = await loaded();

    expect(c.environment.value).toBeNull();
    expect(c.environmentMissing.value).toBe(true);
  });

  it("shows Tokens only where you manage the environment", async () => {
    const c = await loaded();
    expect(c.tabs.value.map((tab) => tab.key)).toEqual([
      "secrets",
      "compare",
      "tokens",
      "activity",
    ]);

    route.params = { projectRef: "payments", environmentName: "prod" };
    await nextTick();
    expect(c.tabs.value.map((tab) => tab.key)).toEqual([
      "secrets",
      "compare",
      "activity",
    ]);
  });

  it("shows Access and Settings to project managers", async () => {
    vi.mocked(projectsApi.listProjects).mockResolvedValue([
      { ...payments, level: "project_manager" },
    ]);
    const c = await loaded();

    expect(c.tabs.value.map((tab) => tab.key)).toEqual([
      "secrets",
      "compare",
      "tokens",
      "access",
      "activity",
      "settings",
    ]);
    expect(c.tabs.value.find((tab) => tab.key === "settings")?.to).toEqual({
      name: "project-settings",
      params: { projectRef: "payments" },
    });
  });

  it("shows Access read-only to people with access.report", async () => {
    capabilities.add("access.report");
    const c = await loaded();

    expect(c.tabs.value.map((tab) => tab.key)).toContain("access");
    expect(c.tabs.value.map((tab) => tab.key)).not.toContain("settings");
  });

  it("keeps the last environment on project-wide tabs", async () => {
    at("environment", { projectRef: "payments", environmentName: "prod" });
    const first = await loaded();
    expect(first.environment.value?.name).toBe("prod");

    at("project-access", { projectRef: "payments" });
    const c = await loaded();

    expect(c.activeTab.value).toBe("access");
    expect(c.projectLevel.value).toBe(true);
    expect(c.environment.value?.name).toBe("prod");
    expect(c.environmentMissing.value).toBe(false);
  });

  it("remembers the environment by id, so a rename keeps it", async () => {
    at("environment", { projectRef: "payments", environmentName: "prod" });
    await loaded();
    vi.mocked(environmentsApi.listEnvironments).mockResolvedValue([
      dev,
      { ...prod, name: "production" },
    ]);

    // Renamed elsewhere, then the project opens in a new tab.
    forgetQueries();
    at("project-settings", { projectRef: "payments" });
    const c = await loaded();

    expect(c.environment.value?.name).toBe("production");
  });

  it("shows a project opened before at once, with no new request", async () => {
    const first = mountController(useProjectController);
    await vi.waitFor(() =>
      expect(first.controller.environments.value).not.toBeNull(),
    );
    first.unmount();

    const { controller: c } = mountController(useProjectController);

    expect(c.environment.value?.id).toBe("env_1");
    await nextTick();
    expect(environmentsApi.listEnvironments).toHaveBeenCalledTimes(1);
    expect(projectsApi.listProjects).toHaveBeenCalledTimes(1);
  });

  it("drops the previous project's list at once and ignores its late answer", async () => {
    let answerPayments!: (list: Environment[]) => void;
    const billingDev = environment("env_9", "dev", {
      projectId: "prj_2",
      projectName: "billing",
    });
    vi.mocked(environmentsApi.listEnvironments).mockImplementation((project) =>
      project === "payments"
        ? new Promise((resolve) => (answerPayments = resolve))
        : Promise.resolve([billingDev]),
    );
    const { controller: c } = mountController(useProjectController);

    at("environment", { projectRef: "billing", environmentName: "dev" });
    await vi.waitFor(() => expect(c.environment.value?.id).toBe("env_9"));
    answerPayments([dev, prod]);
    await nextTick();

    expect(c.environments.value).toEqual([billingDev]);
  });

  it("keeps Access and Settings before the project has environments", async () => {
    vi.mocked(projectsApi.listProjects).mockResolvedValue([
      { ...payments, level: "project_manager" },
    ]);
    vi.mocked(environmentsApi.listEnvironments).mockResolvedValue([]);
    at("project-settings", { projectRef: "payments" });
    const c = await loaded();

    expect(c.tabs.value.map((tab) => tab.key)).toEqual(["access", "settings"]);
    // With no environment to report a level, Your access shows the project's.
    expect(c.meter.value?.label).toBe("Project manager");
  });

  it("says when the project's own details didn't load", async () => {
    vi.mocked(projectsApi.listProjects).mockRejectedValue(new Error("down"));
    const { controller: c } = mountController(useProjectController);

    await vi.waitFor(() =>
      expect(c.projectsError.value).toBe(
        "Could not load this project's details.",
      ),
    );
  });

  it("falls back to Secrets when Settings is opened without Project manager", async () => {
    at("project-settings", { projectRef: "payments" });
    await loaded();

    await vi.waitFor(() =>
      expect(replace).toHaveBeenCalledWith({
        name: "environment",
        params: { projectRef: "payments", environmentName: "dev" },
      }),
    );
  });

  it("opens this environment's activity", async () => {
    const c = await loaded();

    c.openActivity();

    expect(push).toHaveBeenCalledWith({
      name: "environment-activity",
      params: { projectRef: "payments", environmentName: "dev" },
    });
  });

  it("falls back to Secrets when a Tokens link is opened without Manage", async () => {
    at("environment-tokens", {
      projectRef: "payments",
      environmentName: "prod",
    });
    await loaded();

    await vi.waitFor(() =>
      expect(replace).toHaveBeenCalledWith({
        name: "environment",
        params: { projectRef: "payments", environmentName: "prod" },
      }),
    );
  });

  it.each([
    ["manage", "environment-tokens"],
    ["read", "environment"],
  ] as const)(
    "switching from Tokens to an environment you can %s opens %s",
    async (level, name) => {
      at("environment-tokens", {
        projectRef: "payments",
        environmentName: "dev",
      });
      const c = await loaded();

      c.switchEnvironment(environment("env_3", "staging", { level }));

      expect(push).toHaveBeenLastCalledWith({
        name,
        params: { projectRef: "payments", environmentName: "staging" },
      });
    },
  );

  it("stays on Compare when switching environment, re-based on the new one", async () => {
    at("environment-compare", {
      projectRef: "payments",
      environmentName: "dev",
    });
    const c = await loaded();
    expect(c.activeTab.value).toBe("compare");

    c.switchEnvironment(prod);

    expect(push).toHaveBeenLastCalledWith({
      name: "environment-compare",
      params: { projectRef: "payments", environmentName: "prod" },
    });
  });

  it("switches project by name", async () => {
    const c = await loaded();

    c.switchProject({ ...payments, id: "prj_2", name: "search" });

    expect(push).toHaveBeenCalledWith({
      name: "project",
      params: { projectRef: "search" },
    });
  });

  it("creates an environment and opens it", async () => {
    const qa = environment("env_9", "qa");
    vi.mocked(environmentsApi.createEnvironment).mockResolvedValue(qa);
    const c = await loaded();
    vi.mocked(environmentsApi.listEnvironments).mockResolvedValue([
      dev,
      prod,
      qa,
    ]);
    // The new environment is in the list by the time its page opens.
    let listed: string[] = [];
    push.mockImplementation(() => {
      listed = (c.environments.value ?? []).map((item) => item.name);
    });

    await c.createEnvironment("qa");

    expect(listed).toContain("qa");
    expect(environmentsApi.createEnvironment).toHaveBeenCalledWith(
      "prj_1",
      "qa",
    );
    expect(push).toHaveBeenCalledWith({
      name: "environment",
      params: { projectRef: "payments", environmentName: "qa" },
    });
  });

  it("surfaces a failed environment load", async () => {
    vi.mocked(environmentsApi.listEnvironments).mockRejectedValue(
      new Error("down"),
    );
    const { controller: c } = mountController(useProjectController);

    await vi.waitFor(() =>
      expect(c.loadError.value).toBe(
        "Could not load this project's environments.",
      ),
    );
  });

  it("reloads each list on Try again", async () => {
    const c = await loaded();
    const projectCalls = vi.mocked(projectsApi.listProjects).mock.calls.length;
    const envCalls = vi.mocked(environmentsApi.listEnvironments).mock.calls
      .length;

    await c.reload();
    await c.reloadProjects();

    expect(environmentsApi.listEnvironments).toHaveBeenCalledTimes(
      envCalls + 1,
    );
    expect(projectsApi.listProjects).toHaveBeenCalledTimes(projectCalls + 1);
  });

  it("finds the project when the address names it by id", async () => {
    at("environment", { projectRef: "prj_1", environmentName: "dev" });
    const c = await loaded();

    expect(c.project.value?.id).toBe("prj_1");
    expect(c.projectName.value).toBe("payments");
  });

  it("ignores a switch to the project you are on", async () => {
    const c = await loaded();

    c.switchProject(payments);

    expect(push).not.toHaveBeenCalled();
  });

  it("ignores a switch to the environment you are on", async () => {
    const c = await loaded();

    c.switchEnvironment(dev);

    expect(push).not.toHaveBeenCalled();
  });

  it("names the project from the address while the list doesn't have it", async () => {
    at("environment", { projectRef: "ghost", environmentName: "dev" });
    const c = await loaded();

    expect(c.project.value).toBeNull();
    expect(c.projectName.value).toBe("ghost");
  });

  it("lets you manage a project the list doesn't report", async () => {
    at("environment", { projectRef: "ghost", environmentName: "dev" });
    const c = await loaded();

    // Without a project level, the server's default applies.
    expect(c.managesProject.value).toBe(true);
  });

  describe("on a project tab before any environment exists", () => {
    beforeEach(() => {
      vi.mocked(environmentsApi.listEnvironments).mockResolvedValue([]);
      vi.mocked(projectsApi.listProjects).mockResolvedValue([
        { ...payments, level: undefined },
      ]);
      at("project-access", { projectRef: "payments" });
    });

    it("names no environment", async () => {
      const { controller: c } = mountController(useProjectController);
      expect(c.environmentName.value).toBeNull();
      await vi.waitFor(() => expect(c.environments.value).toEqual([]));

      expect(c.environmentName.value).toBeNull();
    });

    it("shows no level when the project reports none", async () => {
      const c = await loaded();

      expect(c.meter.value).toBeNull();
    });

    it("opens no activity", async () => {
      const c = await loaded();

      c.openActivity();

      expect(push).not.toHaveBeenCalled();
    });
  });

  it("shows no level while the named environment is missing", async () => {
    at("environment", { projectRef: "payments", environmentName: "gone" });
    const c = await loaded();

    expect(c.environmentMissing.value).toBe(true);
    expect(c.meter.value).toBeNull();
  });

  it("treats an environment without a level as managed", async () => {
    const legacy = environment("env_7", "legacy");
    vi.mocked(environmentsApi.listEnvironments).mockResolvedValue([legacy]);
    at("environment-tokens", {
      projectRef: "payments",
      environmentName: "legacy",
    });
    const c = await loaded();

    expect(c.managesEnvironment.value).toBe(true);
    c.switchEnvironment(environment("env_8", "old"));
    expect(push).toHaveBeenLastCalledWith({
      name: "environment-tokens",
      params: { projectRef: "payments", environmentName: "old" },
    });
  });

  it("isolates same-name projects across workspaces", async () => {
    const blipsuAdmin = {
      id: "prj_ba",
      name: "admin",
      workspaceId: "wsp_blipsu",
      workspaceName: "blipsu",
      level: "write" as const,
      createdAt: "",
      updatedAt: "",
    };
    const piarumAdmin = {
      id: "prj_pa",
      name: "admin",
      workspaceId: "wsp_piarum",
      workspaceName: "piarum",
      level: "write" as const,
      createdAt: "",
      updatedAt: "",
    };
    const envBa = environment("env_ba", "production", {
      projectId: "prj_ba",
      projectName: "admin",
      workspaceId: "wsp_blipsu",
      workspaceName: "blipsu",
      level: "write",
    });
    const envPa = environment("env_pa", "production", {
      projectId: "prj_pa",
      projectName: "admin",
      workspaceId: "wsp_piarum",
      workspaceName: "piarum",
      level: "write",
    });
    vi.mocked(projectsApi.listProjects).mockResolvedValue([
      blipsuAdmin,
      piarumAdmin,
    ]);
    vi.mocked(environmentsApi.listEnvironments).mockImplementation(
      async (ref) => {
        if (ref === "blipsu/admin" || ref === "prj_ba") return [envBa];
        if (ref === "piarum/admin" || ref === "prj_pa") return [envPa];
        return [];
      },
    );

    at("ws-environment", {
      workspaceSlug: "blipsu",
      projectRef: "admin",
      environmentName: "production",
    });
    const c = await loaded();
    expect(environmentsApi.listEnvironments).toHaveBeenCalledWith(
      "blipsu/admin",
      expect.any(AbortSignal),
    );
    expect(c.project.value?.id).toBe("prj_ba");
    expect(c.environment.value?.id).toBe("env_ba");

    at("ws-environment", {
      workspaceSlug: "piarum",
      projectRef: "admin",
      environmentName: "production",
    });
    await vi.waitFor(() => expect(c.environment.value?.id).toBe("env_pa"));
    expect(environmentsApi.listEnvironments).toHaveBeenCalledWith(
      "piarum/admin",
      expect.any(AbortSignal),
    );
    expect(c.project.value?.id).toBe("prj_pa");
  });
});
