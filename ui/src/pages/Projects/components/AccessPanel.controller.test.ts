import { beforeEach, describe, expect, it, vi } from "vitest";
import { useQuery } from "@pinia/colada";
import { freshPinia } from "~/tests/pinia";
import { useAuthStore } from "~/stores/auth.store";
import { keys } from "~/queries/keys";
import { useAccessPanelController } from "./AccessPanel.controller";
import * as accessApi from "~/services/access.api";
import { ApiError } from "~/services/http.client";
import { mountController } from "~/tests/mount-controller";
import { accessFixture } from "~/tests/people";
import * as agentsApi from "~/services/agents.api";

vi.mock("vue-router", () => ({
  useRoute: () => ({ params: { projectRef: "payments" } }),
}));

vi.mock("~/services/agents.api", async (original) => ({
  ...(await original<typeof agentsApi>()),
  fetchAgentAccess: vi.fn(),
}));

vi.mock("~/services/access.api", async (original) => ({
  ...(await original<typeof accessApi>()),
  fetchProjectAccess: vi.fn(),
  fetchUserAccess: vi.fn(),
  removeGrant: vi.fn(),
}));

const grant = (overrides: Partial<accessApi.Grant>): accessApi.Grant => ({
  id: "grt_1",
  principalType: "user",
  principalId: "usr_member",
  principalLabel: "member@dopbase.com",
  scopeType: "project",
  scopeId: "prj_pay",
  scopeLabel: "payments",
  projectId: "prj_pay",
  level: "read",
  grantedBy: null,
  createdAt: "",
  ...overrides,
});

const access: accessApi.ProjectAccess = {
  project: {
    id: "prj_pay",
    name: "payments",
    level: "project_manager",
    createdAt: "",
    updatedAt: "",
  },
  environments: [
    {
      id: "env_prod",
      projectId: "prj_pay",
      projectName: "payments",
      name: "prod",
      protected: true,
      level: "manage",
      createdAt: "",
      updatedAt: "",
    },
  ],
  grants: [
    grant({
      id: "grt_env",
      scopeType: "environment",
      scopeId: "env_prod",
      scopeLabel: "payments/prod",
      level: "none",
    }),
    grant({ id: "grt_project" }),
  ],
};

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve));
}

beforeEach(() => {
  freshPinia();
  vi.clearAllMocks();
  vi.mocked(accessApi.fetchProjectAccess).mockResolvedValue(access);
  vi.mocked(accessApi.fetchUserAccess).mockResolvedValue(
    accessFixture({ userId: "usr_member", maxLevel: "write" }),
  );
});

describe("useAccessPanelController", () => {
  it("lists project grants before environment grants", async () => {
    const { controller } = mountController(useAccessPanelController);
    await settle();
    expect(accessApi.fetchProjectAccess).toHaveBeenCalledWith(
      "payments",
      expect.any(AbortSignal),
    );
    expect(controller.grants.value.map((item) => item.id)).toEqual([
      "grt_project",
      "grt_env",
    ]);
  });

  it("shows where each grant applies and marks a protected environment", async () => {
    const { controller } = mountController(useAccessPanelController);
    await settle();

    expect(
      controller.rows.value.map((row) => [row.where, row.whereProtected]),
    ).toEqual([
      ["Whole project", false],
      ["prod", true],
    ]);
  });

  it.each([
    ["project_manager", true],
    ["read", false],
  ] as const)(
    "lets only a project manager manage access (%s)",
    async (level, manages) => {
      vi.mocked(accessApi.fetchProjectAccess).mockResolvedValue({
        ...access,
        project: { ...access.project, level },
      });
      const { controller } = mountController(useAccessPanelController);
      await settle();

      expect(controller.canManage.value).toBe(manages);
    },
  );

  it("filters grants by who holds them, ignoring case and spaces", async () => {
    vi.mocked(accessApi.fetchProjectAccess).mockResolvedValue({
      ...access,
      grants: [
        grant({ id: "grt_ana", principalLabel: "ana@dopbase.com" }),
        grant({ id: "grt_bob", principalLabel: "bob@dopbase.com" }),
      ],
    });
    const { controller } = mountController(useAccessPanelController);
    await settle();

    controller.filter.value = "  BOB ";

    expect(controller.rows.value.map((row) => row.grant.id)).toEqual([
      "grt_bob",
    ]);
  });

  it("gives access on the shared page, with this project fixed", async () => {
    const { controller } = mountController(useAccessPanelController);
    await settle();
    expect(controller.giveTo.value).toEqual({
      name: "project-access-give",
      params: { projectRef: "payments" },
    });
  });

  it("opens Change level with the person's role cap", async () => {
    const { controller } = mountController(useAccessPanelController);
    await settle();
    const projectGrant = controller.rows.value[0]!.grant;

    await controller.openChange(projectGrant);

    expect(accessApi.fetchUserAccess).toHaveBeenCalledWith(
      "usr_member",
      expect.any(AbortSignal),
    );
    expect(controller.changePrincipal.value).toEqual({
      type: "user",
      id: "usr_member",
      label: "member@dopbase.com",
      maxLevel: "write",
    });
    expect(controller.changing.value).toBe(projectGrant);
  });

  it("closes Change level and reloads the grants once a level is saved", async () => {
    const { controller } = mountController(useAccessPanelController);
    await settle();
    await controller.openChange(controller.rows.value[0]!.grant);

    await controller.changed();

    expect(controller.changing.value).toBeNull();
    expect(accessApi.fetchProjectAccess).toHaveBeenCalledTimes(2);
  });

  it("opens Change level uncapped when their role can't be read", async () => {
    vi.mocked(accessApi.fetchUserAccess).mockRejectedValueOnce(
      new ApiError(403, { FORBIDDEN: "No." }),
    );
    const { controller } = mountController(useAccessPanelController);
    await settle();

    await controller.openChange(access.grants[1]!);

    expect(controller.changing.value).toBe(access.grants[1]);
    expect(controller.changePrincipal.value).toEqual({
      type: "user",
      id: "usr_member",
      label: "member@dopbase.com",
    });
  });

  it("opens Change level for a group without reading a role", async () => {
    const { controller } = mountController(useAccessPanelController);
    await settle();
    const group = grant({
      principalType: "group",
      principalId: "grp_backend",
      principalLabel: "Backend",
    });

    await controller.openChange(group);

    expect(accessApi.fetchUserAccess).not.toHaveBeenCalled();
    expect(controller.changing.value).toBe(group);
    expect(controller.changePrincipal.value).toEqual({
      type: "group",
      id: "grp_backend",
      label: "Backend",
    });
  });

  it("refreshes the project lists on screen after removing a grant", async () => {
    vi.mocked(accessApi.removeGrant).mockResolvedValueOnce();
    const listProjects = vi.fn().mockResolvedValue([]);
    mountController(() =>
      useQuery({ key: keys.projects, query: listProjects }),
    );
    const { controller } = mountController(useAccessPanelController);
    await settle();

    await controller.remove(access.grants[1]!);

    // What someone reaches, the viewer included, may have changed with it.
    expect(listProjects).toHaveBeenCalledTimes(2);
    expect(accessApi.fetchProjectAccess).toHaveBeenCalledTimes(2);
  });

  it("explains a removal the server refuses", async () => {
    vi.mocked(accessApi.removeGrant).mockRejectedValueOnce(
      new ApiError(403, { SELF_GRANT: "You can't change your own access." }),
    );
    const { controller } = mountController(useAccessPanelController);
    await settle();
    await controller.remove(access.grants[1]!);
    expect(controller.actionError.value).toBe(
      "You can't change your own access.",
    );
  });

  it("without RBAC lets you change only AI agents' access", async () => {
    useAuthStore().session = {
      adminId: "usr_lead",
      email: "lead@dopbase.com",
      sessionKind: "browser",
      recentAuthentication: true,
      role: "admin",
      capabilities: [],
      features: [],
    };
    vi.mocked(accessApi.fetchProjectAccess).mockResolvedValue({
      ...access,
      grants: [
        grant({ id: "grt_person" }),
        grant({
          id: "grt_group",
          principalType: "group",
          principalLabel: "Backend",
        }),
        grant({
          id: "grt_agent",
          principalType: "agent",
          principalId: "usr_bot",
          principalLabel: "deploy-bot",
        }),
      ],
    });
    const { controller } = mountController(useAccessPanelController);
    await settle();
    const editable = Object.fromEntries(
      controller.rows.value.map((row) => [row.grant.id, row.editable]),
    );
    expect(editable).toEqual({
      grt_person: false,
      grt_group: false,
      grt_agent: true,
    });
  });
  it("opens Change level with an agent's role cap", async () => {
    vi.mocked(agentsApi.fetchAgentAccess).mockResolvedValue(
      accessFixture({ userId: "usr_bot", maxLevel: "read" }),
    );
    const { controller } = mountController(useAccessPanelController);
    await settle();

    await controller.openChange(
      grant({ principalType: "agent", principalId: "usr_bot" }),
    );

    expect(agentsApi.fetchAgentAccess).toHaveBeenCalledWith(
      "usr_bot",
      expect.any(AbortSignal),
    );
    expect(accessApi.fetchUserAccess).not.toHaveBeenCalled();
    expect(controller.changePrincipal.value?.maxLevel).toBe("read");
  });

  it("closes Change level without reloading the grants", async () => {
    const { controller } = mountController(useAccessPanelController);
    await settle();
    await controller.openChange(controller.rows.value[0]!.grant);

    controller.closeChange();

    expect(controller.changing.value).toBeNull();
    expect(accessApi.fetchProjectAccess).toHaveBeenCalledTimes(1);
  });

  it("loads the grants again on demand", async () => {
    const { controller } = mountController(useAccessPanelController);
    await settle();

    await controller.load();

    expect(accessApi.fetchProjectAccess).toHaveBeenCalledTimes(2);
  });

  it("clears the grants already shown when a reload fails", async () => {
    const { controller } = mountController(useAccessPanelController);
    await settle();
    expect(controller.rows.value).not.toEqual([]);
    vi.mocked(accessApi.fetchProjectAccess).mockRejectedValue(new Error(""));

    await controller.load();
    await settle();

    expect(controller.access.value).toBeNull();
    expect(controller.rows.value).toEqual([]);
    expect(controller.loadError.value).toBe(
      "Could not load who has access to this project.",
    );
    expect(controller.canManage.value).toBe(false);
  });
});
