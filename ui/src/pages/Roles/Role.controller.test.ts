import { nextTick } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useQueryCache } from "@pinia/colada";
import { freshPinia } from "~/tests/pinia";
import { keys } from "~/queries/keys";
import { useRoleController } from "./Role.controller";
import * as rolesApi from "~/services/roles.api";
import { ApiError } from "~/services/http.client";
import { mountController } from "~/tests/mount-controller";
import {
  adminRole,
  agentRole,
  memberRole,
  roleFixture,
  settle,
  viewerRole,
} from "~/tests/people";

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("vue-router", async () => {
  const { reactive } = await import("vue");
  const live = reactive({
    name: "role-new",
    params: {} as Record<string, string>,
    query: {} as Record<string, string>,
  });
  return { useRoute: () => live, useRouter: () => router, __route: live };
});

vi.mock("~/services/roles.api", async (original) => ({
  ...(await original<typeof rolesApi>()),
  fetchRoles: vi.fn(),
  createRole: vi.fn(),
  updateRole: vi.fn(),
}));

type LiveRoute = {
  name: string;
  params: Record<string, string>;
  query: Record<string, string>;
};

async function at(name: string, params = {}, query = {}): Promise<void> {
  const mod = (await import("vue-router")) as unknown as { __route: LiveRoute };
  Object.assign(mod.__route, { name, params, query });
}

beforeEach(async () => {
  freshPinia();
  vi.clearAllMocks();
  await at("role-new");
  vi.mocked(rolesApi.fetchRoles).mockResolvedValue([
    adminRole,
    memberRole,
    agentRole,
    viewerRole,
  ]);
  vi.mocked(rolesApi.createRole).mockResolvedValue(viewerRole);
  vi.mocked(rolesApi.updateRole).mockResolvedValue(viewerRole);
});

describe("useRoleController", () => {
  it("starts a new role that signs in and holds personal tokens", async () => {
    const { controller } = mountController(useRoleController);
    await settle();
    expect(controller.isNew.value).toBe(true);
    expect(controller.readOnly.value).toBe(false);
    expect(controller.title.value).toBe("New role");
    expect(controller.settings.value).toEqual({
      name: "",
      description: "",
      capabilities: ["tokens.personal"],
      maxLevel: "read",
      tokenScope: "data",
      tokenMaxLevel: "read",
      tokenMaxTtlDays: 365,
      tokenDefaultTtlDays: 30,
      signIn: "interactive",
    });
  });

  it("sums up the role as the form changes", async () => {
    const { controller } = mountController(useRoleController);
    await settle();

    controller.name.value = "Developer";
    controller.maxLevel.value = "write";
    controller.toggle("agents.view", true);

    expect(controller.summary.value.sentence).toBe(
      "Developer reaches Write and holds 2 of 14 capabilities.",
    );
  });

  it("creates the role and goes back to the list", async () => {
    const { controller } = mountController(useRoleController);
    await settle();
    controller.name.value = " Viewer ";
    controller.maxLevel.value = "read";
    controller.toggle("audit.read", true);
    controller.toggle("users.view", true);
    expect(await controller.save()).toBe(true);
    expect(rolesApi.createRole).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Viewer",
        // Checklist order, not the order they were ticked.
        capabilities: ["users.view", "audit.read", "tokens.personal"],
        signIn: "interactive",
      }),
    );
    expect(router.push).toHaveBeenCalledWith({ name: "roles" });
  });

  it("keeps what you typed when the role list refreshes in the background", async () => {
    await at("role", { roleId: viewerRole.id });
    const { controller } = mountController(useRoleController);
    await settle();
    expect(controller.name.value).toBe(viewerRole.name);

    controller.name.value = "Read only";
    await useQueryCache().invalidateQueries({ key: keys.roles });
    await settle();

    expect(rolesApi.fetchRoles).toHaveBeenCalledTimes(2);
    expect(controller.name.value).toBe("Read only");
  });

  it("asks for a name first", async () => {
    const { controller } = mountController(useRoleController);
    await settle();
    expect(await controller.save()).toBe(false);
    expect(controller.nameError.value).toBe("Enter a role name.");
    expect(rolesApi.createRole).not.toHaveBeenCalled();
  });

  it("sends no token settings that matter once tokens are off", async () => {
    const { controller } = mountController(useRoleController);
    await settle();
    controller.toggle("tokens.personal", false);
    expect(controller.holdsTokens.value).toBe(false);
    expect(controller.settings.value.tokenScope).toBe("none");
  });

  it("pulls a role's 90-day default down when its longest lifetime drops to 30", async () => {
    await at("role", { roleId: "rol_viewer" });
    vi.mocked(rolesApi.fetchRoles).mockResolvedValue([
      roleFixture({
        ...viewerRole,
        tokenDefaultTtlDays: 90,
        tokenMaxTtlDays: 365,
      }),
    ]);
    const { controller } = mountController(useRoleController);
    await settle();
    expect(controller.settings.value.tokenDefaultTtlDays).toBe(90);
    controller.tokenLifetime.value = "30";
    expect(controller.settings.value.tokenDefaultTtlDays).toBe(30);
  });

  describe("duplicating from ?from=", () => {
    beforeEach(() => {
      vi.mocked(rolesApi.fetchRoles).mockResolvedValue([
        roleFixture({
          ...adminRole,
          capabilities: [...adminRole.capabilities, "roles.manage"],
        }),
        agentRole,
      ]);
    });

    it("names the page after the role it copies", async () => {
      await at("role-new", {}, { from: "rol_admin" });
      const { controller } = mountController(useRoleController);
      await settle();
      expect(controller.title.value).toBe("New role from Admin");
    });

    it("suggests a new name for the copy", async () => {
      await at("role-new", {}, { from: "rol_admin" });
      const { controller } = mountController(useRoleController);
      await settle();
      expect(controller.name.value).toBe("Admin copy");
    });

    it("copies the capabilities a role can hold, leaving root-only ones out", async () => {
      await at("role-new", {}, { from: "rol_admin" });
      const { controller } = mountController(useRoleController);
      await settle();
      expect(controller.capabilities.value).toEqual(adminRole.capabilities);
    });

    it("starts a copy of an agent role on password or single sign-on", async () => {
      await at("role-new", {}, { from: "rol_ai_agent" });
      const { controller } = mountController(useRoleController);
      await settle();
      expect(controller.signIn.value).toBe("interactive");
    });

    it("keeps the copied role's token lifetime", async () => {
      await at("role-new", {}, { from: "rol_ai_agent" });
      const { controller } = mountController(useRoleController);
      await settle();
      expect(controller.tokenLifetime.value).toBe("90");
    });
  });

  it("opens a built-in role read only and won't save it", async () => {
    await at("role", { roleId: "rol_member" });
    const { controller } = mountController(useRoleController);
    await settle();
    expect(controller.readOnly.value).toBe(true);
    expect(controller.title.value).toBe("Member");
    controller.toggle("users.view", true);
    expect(controller.capabilities.value).not.toContain("users.view");
    expect(await controller.save()).toBe(false);
    expect(rolesApi.updateRole).not.toHaveBeenCalled();
  });

  it("duplicates from a built-in role's page", async () => {
    await at("role", { roleId: "rol_member" });
    const { controller } = mountController(useRoleController);
    await settle();
    controller.duplicate();
    expect(router.push).toHaveBeenCalledWith({
      name: "role-new",
      query: { from: "rol_member" },
    });
  });

  it("saves a custom role without sending its sign-in", async () => {
    await at("role", { roleId: "rol_viewer" });
    const { controller } = mountController(useRoleController);
    await settle();
    expect(controller.name.value).toBe("Viewer");
    controller.maxLevel.value = "write";
    expect(await controller.save()).toBe(true);
    const [id, sent] = vi.mocked(rolesApi.updateRole).mock.calls[0]!;
    expect(id).toBe("rol_viewer");
    expect(sent).toMatchObject({ name: "Viewer", maxLevel: "write" });
    expect(sent).not.toHaveProperty("signIn");
  });

  it("keeps grants.manage, which the editor hides, when saving", async () => {
    await at("role", { roleId: "rol_viewer" });
    vi.mocked(rolesApi.fetchRoles).mockResolvedValue([
      roleFixture({
        ...viewerRole,
        capabilities: ["tokens.personal", "grants.manage"],
      }),
    ]);
    const { controller } = mountController(useRoleController);
    await settle();
    controller.toggle("agents.view", true);
    expect(await controller.save()).toBe(true);
    const [, sent] = vi.mocked(rolesApi.updateRole).mock.calls[0]!;
    expect(sent.capabilities).toEqual([
      "tokens.personal",
      "agents.view",
      "grants.manage",
    ]);
  });

  it("says when the role no longer exists", async () => {
    await at("role", { roleId: "rol_gone" });
    const { controller } = mountController(useRoleController);
    await settle();
    expect(controller.notFound.value).toBe(true);
  });

  it("shows the server's reason and stays on the page", async () => {
    vi.mocked(rolesApi.createRole).mockRejectedValueOnce(
      new ApiError(422, {
        ROLE_TOKEN_SCOPE_INVALID: "Token settings need Hold personal tokens.",
      }),
    );
    const { controller } = mountController(useRoleController);
    await settle();
    controller.name.value = "Viewer";
    expect(await controller.save()).toBe(false);
    expect(controller.saveError.value).toBe(
      "Token settings need Hold personal tokens.",
    );
    expect(controller.saving.value).toBe(false);
    expect(router.push).not.toHaveBeenCalled();
  });

  it("stays quiet when the reauthentication is cancelled", async () => {
    vi.mocked(rolesApi.createRole).mockRejectedValueOnce(
      new DOMException("Cancelled.", "AbortError"),
    );
    const { controller } = mountController(useRoleController);
    await settle();
    controller.name.value = "Viewer";
    expect(await controller.save()).toBe(false);
    expect(controller.saveError.value).toBeNull();
  });

  it("has nothing to duplicate on a new role", async () => {
    const { controller } = mountController(useRoleController);
    await settle();
    controller.duplicate();
    expect(router.push).not.toHaveBeenCalled();
  });

  it("says why roles couldn't load", async () => {
    vi.mocked(rolesApi.fetchRoles).mockRejectedValueOnce(
      new ApiError(403, { ACCESS_DENIED: "Only root manages roles." }),
    );
    const { controller } = mountController(useRoleController);
    await settle();
    expect(controller.loadError.value).toBe("Only root manages roles.");
  });

  it("sums up against no roles before the list answers", () => {
    const { controller } = mountController(useRoleController);
    expect(controller.roles.value).toBeNull();
    expect(controller.summary.value.givers).toBe("Only root");
    expect(controller.summary.value.closest).toBeNull();
  });

  it("calls a missing role Role", async () => {
    await at("role", { roleId: "rol_gone" });
    const { controller } = mountController(useRoleController);
    await settle();
    expect(controller.title.value).toBe("Role");
  });

  it("starts fresh when the role to duplicate is gone", async () => {
    await at("role-new", {}, { from: "rol_gone" });
    const { controller } = mountController(useRoleController);
    await settle();
    expect(controller.source.value).toBeNull();
    expect(controller.title.value).toBe("New role");
  });

  it("keeps a lifetime set outside the editor when saving another change", async () => {
    vi.mocked(rolesApi.fetchRoles).mockResolvedValue([
      roleFixture({
        id: "rol_short",
        builtin: false,
        tokenMaxTtlDays: 7,
        tokenDefaultTtlDays: 7,
      }),
    ]);
    await at("role", { roleId: "rol_short" });
    const { controller } = mountController(useRoleController);
    await settle();
    controller.description.value = "Short-lived tokens";
    expect(await controller.save()).toBe(true);
    expect(rolesApi.updateRole).toHaveBeenCalledWith(
      "rol_short",
      expect.objectContaining({ tokenMaxTtlDays: 7, tokenDefaultTtlDays: 7 }),
    );
  });

  it("offers the role's own lifetime beside the usual choices", async () => {
    vi.mocked(rolesApi.fetchRoles).mockResolvedValue([
      roleFixture({ id: "rol_long", builtin: false, tokenMaxTtlDays: 1095 }),
    ]);
    await at("role", { roleId: "rol_long" });
    const { controller } = mountController(useRoleController);
    await settle();
    expect(
      controller.lifetimeOptions.value.map((option) => option.value),
    ).toEqual(["30", "90", "365", "1095"]);
  });

  it("labels a one-day lifetime choice in the singular", async () => {
    vi.mocked(rolesApi.fetchRoles).mockResolvedValue([
      roleFixture({ id: "rol_short", builtin: false, tokenMaxTtlDays: 1 }),
    ]);
    await at("role", { roleId: "rol_short" });
    const { controller } = mountController(useRoleController);
    await settle();
    expect(controller.lifetimeOptions.value[0]).toEqual({
      value: "1",
      label: "1 day",
    });
  });

  it("lists a usual lifetime only once", async () => {
    await at("role", { roleId: "rol_viewer" });
    const { controller } = mountController(useRoleController);
    await settle();
    expect(
      controller.lifetimeOptions.value.map((option) => option.value),
    ).toEqual(["30", "90", "365"]);
  });

  it("shows a built-in role's write tokens as Write", async () => {
    await at("role", { roleId: "rol_ai_agent" });
    const { controller } = mountController(useRoleController);
    await settle();
    expect(controller.tokenMaxLevel.value).toBe("write");
    expect(controller.summary.value.tokens).toBe("Write · 90 days");
  });

  it("keeps a custom role's write tokens when saving another change", async () => {
    vi.mocked(rolesApi.fetchRoles).mockResolvedValue([
      roleFixture({
        ...viewerRole,
        maxLevel: "write",
        tokenMaxLevel: "write",
      }),
    ]);
    await at("role", { roleId: "rol_viewer" });
    const { controller } = mountController(useRoleController);
    await settle();
    controller.description.value = "Changes secrets";
    expect(await controller.save()).toBe(true);
    expect(rolesApi.updateRole).toHaveBeenCalledWith(
      "rol_viewer",
      expect.objectContaining({ tokenMaxLevel: "write" }),
    );
  });

  it.each([
    ["metadata", ["metadata"]],
    ["read", ["metadata", "read"]],
    ["manage", ["metadata", "read", "write"]],
  ] as const)(
    "offers token levels up to what a %s role reaches",
    async (maxLevel, offered) => {
      const { controller } = mountController(useRoleController);
      await settle();
      controller.maxLevel.value = maxLevel;
      expect(
        controller.tokenLevelOptions.value.map((option) => option.value),
      ).toEqual(offered);
    },
  );

  it("lowers the token level when the role's reach drops below it", async () => {
    vi.mocked(rolesApi.fetchRoles).mockResolvedValue([
      roleFixture({
        ...viewerRole,
        maxLevel: "write",
        tokenMaxLevel: "write",
      }),
    ]);
    await at("role", { roleId: "rol_viewer" });
    const { controller } = mountController(useRoleController);
    await settle();
    controller.maxLevel.value = "read";
    await nextTick();
    expect(controller.settings.value.tokenMaxLevel).toBe("read");
  });
});
