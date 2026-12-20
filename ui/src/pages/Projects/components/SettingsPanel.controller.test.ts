import { beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { useQuery } from "@pinia/colada";
import { useSettingsPanelController } from "./SettingsPanel.controller";
import { projectsQuery } from "~/queries/projects";
import * as projectsApi from "~/services/projects.api";
import * as environmentsApi from "~/services/environments.api";
import * as secretsApi from "~/services/secrets.api";
import * as tokensApi from "~/services/tokens.api";
import * as accessApi from "~/services/access.api";
import type { Environment, Project } from "~/services";
import { mountController } from "~/tests/mount-controller";

const { push, replace } = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
}));
vi.mock("vue-router", () => ({ useRouter: () => ({ push, replace }) }));
vi.mock("~/services/projects.api");
vi.mock("~/services/environments.api");
vi.mock("~/services/secrets.api");
vi.mock("~/services/tokens.api");
vi.mock("~/services/access.api", async (original) => ({
  ...(await original<typeof accessApi>()),
  fetchProjectAccess: vi.fn(),
}));

const payments: Project = {
  id: "prj_pay",
  name: "payments",
  level: "project_manager",
  createdAt: "",
  updatedAt: "",
};

function environment(
  id: string,
  name: string,
  extra: Partial<Environment> = {},
) {
  return {
    id,
    projectId: "prj_pay",
    projectName: "payments",
    name,
    level: "manage" as const,
    createdAt: "",
    updatedAt: "",
    ...extra,
  };
}

const dev = environment("env_dev", "dev");
const prod = environment("env_prod", "prod", { protected: true });
const secret = { key: "A", version: 1, createdAt: "", updatedAt: "" };
const token = {
  id: "tok",
  environmentId: "env_prod",
  name: "deploy",
  createdAt: "",
  expiresAt: null,
  lastUsedAt: null,
  revokedAt: null,
};

let changed = vi.fn();

function panel() {
  changed = vi.fn();
  return mountController(() =>
    useSettingsPanelController(ref(payments), ref([dev, prod]), changed),
  ).controller;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(secretsApi.listSecrets).mockImplementation(async (id) =>
    id === "env_dev" ? [secret, secret] : [secret],
  );
  vi.mocked(tokensApi.listTokens).mockImplementation(async (id) =>
    id === "env_prod"
      ? [token, { ...token, id: "tok_old", revokedAt: "2026-01-01" }]
      : [],
  );
  vi.mocked(accessApi.fetchProjectAccess).mockResolvedValue({
    project: payments,
    environments: [dev, prod],
    grants: [
      { scopeId: "env_prod" },
      { scopeId: "prj_pay" },
    ] as accessApi.Grant[],
  });
});

describe("useSettingsPanelController", () => {
  it("counts secrets, live runner tokens and grants", async () => {
    const c = panel();

    await vi.waitFor(() =>
      expect(c.stats.value).toEqual({
        env_dev: { secrets: 2, tokens: 0 },
        env_prod: { secrets: 1, tokens: 1 },
      }),
    );
    await vi.waitFor(() =>
      expect(c.projectDeleteSummary.value).toBe(
        "Deletes 2 environments, 3 secrets, 1 runner token and 2 grants. Audit events stay.",
      ),
    );
  });

  it("cancels the counts still loading when it unmounts", async () => {
    vi.mocked(secretsApi.listSecrets).mockReturnValue(new Promise(() => {}));
    const { unmount } = mountController(() =>
      useSettingsPanelController(ref(payments), ref([dev, prod]), vi.fn()),
    );
    const signal = vi.mocked(secretsApi.listSecrets).mock.calls[0]![1]!;

    unmount();

    expect(signal.aborted).toBe(true);
  });

  it("renames the project, moves to its new address and reloads the tree", async () => {
    vi.mocked(projectsApi.renameProject).mockResolvedValue({
      ...payments,
      name: "billing",
    });
    vi.mocked(projectsApi.listProjects).mockResolvedValue([payments]);
    changed = vi.fn();
    // The page's project list, which has to learn the new name.
    const { controller } = mountController(() => ({
      projects: useQuery(projectsQuery),
      panel: useSettingsPanelController(
        ref(payments),
        ref([dev, prod]),
        changed,
      ),
    }));
    const c = controller.panel;
    await vi.waitFor(() =>
      expect(controller.projects.data.value).toEqual([payments]),
    );
    expect(c.nameChanged.value).toBe(false);
    vi.mocked(projectsApi.listProjects).mockResolvedValue([
      { ...payments, name: "billing" },
    ]);

    c.name.value = "billing";
    expect(c.nameChanged.value).toBe(true);
    await c.saveName();

    expect(projectsApi.renameProject).toHaveBeenCalledWith(
      "prj_pay",
      "billing",
    );
    expect(replace).toHaveBeenCalledWith({
      name: "project-settings",
      params: { projectRef: "billing" },
    });
    // The new address unmounts the panel, whose `changed` event would then
    // never reach the page, so the panel reloads the list itself.
    expect(controller.projects.data.value).toEqual([
      { ...payments, name: "billing" },
    ]);
  });

  it.each([true, false])("sends protection %s and reloads", async (value) => {
    vi.mocked(environmentsApi.setEnvironmentProtected).mockResolvedValue(dev);
    const c = panel();

    await c.setProtected(dev, value);

    expect(environmentsApi.setEnvironmentProtected).toHaveBeenCalledWith(
      "env_dev",
      value,
    );
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("lists what deleting an environment removes", async () => {
    const c = panel();
    await vi.waitFor(() => expect(c.stats.value.env_dev).toBeDefined());
    await vi.waitFor(() =>
      expect(c.projectDeleteSummary.value).toContain("2 grants"),
    );

    c.startDelete({ kind: "environment", environment: dev });

    expect(c.deleteCounts.value).toEqual([
      { label: "secrets and their history", count: 2 },
      { label: "runner tokens", count: 0 },
      { label: "grants on this environment", count: 0 },
    ]);
  });

  it("deletes the environment and reloads the page", async () => {
    vi.mocked(environmentsApi.deleteEnvironment).mockResolvedValue({
      projects: 0,
      environments: 1,
      secrets: 1,
      tokens: 1,
    });
    const c = panel();
    c.startDelete({ kind: "environment", environment: prod });

    await c.confirmDelete();

    expect(environmentsApi.deleteEnvironment).toHaveBeenCalledWith("env_prod");
    expect(c.deleting.value).toBeNull();
    expect(changed).toHaveBeenCalledOnce();
  });

  it("deletes the project and goes back to Projects", async () => {
    vi.mocked(projectsApi.deleteProject).mockResolvedValue({
      projects: 1,
      environments: 2,
      secrets: 3,
      tokens: 1,
    });
    const c = panel();

    c.startDelete({ kind: "project" });
    await c.confirmDelete();

    expect(projectsApi.deleteProject).toHaveBeenCalledWith("prj_pay");
    expect(push).toHaveBeenCalledWith({ name: "projects" });
  });

  it("creates and renames environments through the name dialog", async () => {
    const c = panel();

    c.dialog.value = { kind: "new-environment" };
    await c.submitName("qa");
    c.dialog.value = { kind: "rename-environment", environment: dev };
    await c.submitName("development");

    expect(environmentsApi.createEnvironment).toHaveBeenCalledWith(
      "payments",
      "qa",
    );
    expect(environmentsApi.renameEnvironment).toHaveBeenCalledWith(
      "env_dev",
      "development",
    );
    expect(changed).toHaveBeenCalledTimes(2);
  });
  it("doesn't rename when the name is unchanged", async () => {
    const c = panel();

    await c.saveName();

    expect(projectsApi.renameProject).not.toHaveBeenCalled();
  });

  it("explains a failed rename", async () => {
    vi.mocked(projectsApi.renameProject).mockRejectedValue(new Error(""));
    const c = panel();

    c.name.value = "billing";
    await c.saveName();

    expect(c.nameError.value).toBe("Could not rename the project.");
  });

  it("explains a failed protection change", async () => {
    vi.mocked(environmentsApi.setEnvironmentProtected).mockRejectedValue(
      new Error(""),
    );
    const c = panel();

    await c.setProtected(dev, true);

    expect(c.actionError.value).toBe(
      "Could not change the environment's protection.",
    );
  });

  it("deletes nothing when no delete was started", async () => {
    const c = panel();

    await c.confirmDelete();

    expect(environmentsApi.deleteEnvironment).not.toHaveBeenCalled();
    expect(projectsApi.deleteProject).not.toHaveBeenCalled();
  });

  it("explains a failed environment delete", async () => {
    vi.mocked(environmentsApi.deleteEnvironment).mockRejectedValue(
      new Error(""),
    );
    const c = panel();

    c.startDelete({ kind: "environment", environment: dev });
    await c.confirmDelete();

    expect(c.deleteError.value).toBe("The environment could not be deleted.");
  });

  it("explains a failed project delete", async () => {
    vi.mocked(projectsApi.deleteProject).mockRejectedValue(new Error(""));
    const c = panel();

    c.startDelete({ kind: "project" });
    await c.confirmDelete();

    expect(c.deleteError.value).toBe("The project could not be deleted.");
  });

  it("closes a delete that failed when cancelled", async () => {
    vi.mocked(projectsApi.deleteProject).mockRejectedValue(new Error(""));
    const c = panel();
    c.startDelete({ kind: "project" });
    await c.confirmDelete();

    c.cancelDelete();

    expect(c.deleting.value).toBeNull();
  });

  function withoutProject() {
    changed = vi.fn();
    return mountController(() =>
      useSettingsPanelController(ref(null), ref([]), changed),
    ).controller;
  }

  it("creates no environment while no project is open", async () => {
    const c = withoutProject();
    c.dialog.value = { kind: "new-environment" };

    await expect(c.submitName("qa")).resolves.toBeUndefined();

    expect(environmentsApi.createEnvironment).not.toHaveBeenCalled();
  });

  it("counts zero of everything in a project without environments", () => {
    const c = withoutProject();

    c.startDelete({ kind: "project" });

    expect(c.deleteCounts.value.map((part) => part.count)).toEqual([
      0, 0, 0, 0,
    ]);
  });

  it("leaves the name empty while no project is open", () => {
    expect(withoutProject().name.value).toBe("");
  });

  it("leaves counts that failed to load out of the project summary", async () => {
    vi.mocked(secretsApi.listSecrets).mockRejectedValue(new Error("down"));
    vi.mocked(tokensApi.listTokens).mockRejectedValue(new Error("down"));
    const c = panel();

    await vi.waitFor(() =>
      expect(c.stats.value.env_dev).toEqual({ secrets: null, tokens: null }),
    );
    await vi.waitFor(() =>
      expect(c.projectDeleteSummary.value).toBe(
        "Deletes 2 environments, their secrets, their runner tokens and 2 grants. Audit events stay.",
      ),
    );
  });

  it("gives no secret total when one environment's secrets failed to load", async () => {
    vi.mocked(secretsApi.listSecrets).mockImplementation(async (id) => {
      if (id === "env_prod") throw new Error("down");
      return [secret, secret];
    });
    const c = panel();

    await vi.waitFor(() => expect(c.stats.value.env_prod?.secrets).toBeNull());
    await vi.waitFor(() =>
      expect(c.projectDeleteSummary.value).toBe(
        "Deletes 2 environments, their secrets, 1 runner token and 2 grants. Audit events stay.",
      ),
    );
  });

  it("lists only the counts it could read before deleting a project", async () => {
    vi.mocked(secretsApi.listSecrets).mockRejectedValue(new Error("down"));
    vi.mocked(tokensApi.listTokens).mockRejectedValue(new Error("down"));
    const c = panel();
    await vi.waitFor(() =>
      expect(c.stats.value.env_prod).toEqual({ secrets: null, tokens: null }),
    );
    await vi.waitFor(() =>
      expect(c.projectDeleteSummary.value).toContain("2 grants"),
    );

    c.startDelete({ kind: "project" });

    expect(c.deleteCounts.value).toEqual([
      { label: "environments", count: 2 },
      { label: "grants", count: 2 },
    ]);
  });

  it("lists only the counts it could read before deleting an environment", async () => {
    vi.mocked(tokensApi.listTokens).mockRejectedValue(new Error("down"));
    const c = panel();
    await vi.waitFor(() =>
      expect(c.stats.value.env_prod).toEqual({ secrets: 1, tokens: null }),
    );
    await vi.waitFor(() =>
      expect(c.projectDeleteSummary.value).toContain("2 grants"),
    );

    c.startDelete({ kind: "environment", environment: prod });

    expect(c.deleteCounts.value).toEqual([
      { label: "secret and its history", count: 1 },
      { label: "grant on this environment", count: 1 },
    ]);
  });

  it("lets anyone manage an environment with no level", () => {
    const c = panel();
    expect(c.canManage({ ...dev, level: undefined })).toBe(true);
  });

  it("keeps a delete open while it runs", async () => {
    vi.mocked(environmentsApi.deleteEnvironment).mockReturnValue(
      new Promise(() => {}),
    );
    const c = panel();
    c.startDelete({ kind: "environment", environment: dev });
    void c.confirmDelete();

    c.cancelDelete();

    expect(c.deleting.value).toEqual({ kind: "environment", environment: dev });
  });
});
