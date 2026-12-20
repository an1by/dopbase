import { beforeEach, describe, expect, it, vi } from "vitest";
import { freshPinia } from "~/tests/pinia";
import {
  CAPABILITY_LABELS,
  ROLE_CAPABILITIES,
  toRoleRow,
  useRolesController,
} from "./Roles.controller";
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
vi.mock("vue-router", () => ({ useRouter: () => router }));

vi.mock("~/services/roles.api", async (original) => ({
  ...(await original<typeof rolesApi>()),
  fetchRoles: vi.fn(),
  deleteRole: vi.fn(),
}));

beforeEach(() => {
  freshPinia();
  vi.clearAllMocks();
  // The server sorts by rank; a custom role can rank above a built-in.
  vi.mocked(rolesApi.fetchRoles).mockResolvedValue([
    roleFixture({ ...viewerRole, rank: 5 }),
    adminRole,
    memberRole,
    agentRole,
  ]);
});

describe("capability checklist", () => {
  it("never offers root-only capabilities", () => {
    for (const capability of rolesApi.ROOT_ONLY_CAPABILITIES) {
      expect(ROLE_CAPABILITIES).not.toContain(capability);
    }
  });

  it("labels every capability it lists", () => {
    expect(
      ROLE_CAPABILITIES.filter((capability) => !CAPABILITY_LABELS[capability]),
    ).toEqual([]);
  });

  it("lists each capability in one group only", () => {
    expect(new Set(ROLE_CAPABILITIES).size).toBe(ROLE_CAPABILITIES.length);
  });
});

describe("toRoleRow", () => {
  it.each([
    ["the root-only roles.manage", "roles.manage"],
    ["the hidden grants.manage", "grants.manage"],
  ] as const)("leaves %s out of the count", (_, capability) => {
    const row = toRoleRow(
      roleFixture({ capabilities: ["tokens.personal", capability] }),
    );
    expect(row.capabilityCount).toBe(1);
  });

  it("says how holders sign in", () => {
    expect(toRoleRow(memberRole).signsIn).toBe("Password or SSO");
    expect(toRoleRow(agentRole).signsIn).toBe("Token only");
  });

  it("links to the role's page", () => {
    expect(toRoleRow(agentRole).to).toEqual({
      name: "role",
      params: { roleId: "rol_ai_agent" },
    });
  });

  it("shows how far the role reaches", () => {
    expect(toRoleRow(agentRole).reach.label).toBe("Write");
  });
});

describe("useRolesController", () => {
  it("lists built-in roles before custom ones, keeping the server's order", async () => {
    const { controller } = mountController(useRolesController);
    await settle();
    expect(controller.rows.value.map((row) => row.role.name)).toEqual([
      "Admin",
      "Member",
      "AI agent",
      "Viewer",
    ]);
  });

  it("starts a duplicate from the role's settings", () => {
    const { controller } = mountController(useRolesController);
    controller.duplicate(adminRole);
    expect(router.push).toHaveBeenCalledWith({
      name: "role-new",
      query: { from: "rol_admin" },
    });
  });

  it("deletes a custom role and reloads the list", async () => {
    vi.mocked(rolesApi.deleteRole).mockResolvedValueOnce();
    const { controller } = mountController(useRolesController);
    await settle();
    controller.askDelete(viewerRole);
    await controller.confirmDelete();
    expect(rolesApi.deleteRole).toHaveBeenCalledWith("rol_viewer");
    expect(controller.deleting.value).toBeNull();
    expect(rolesApi.fetchRoles).toHaveBeenCalledTimes(2);
  });

  it("explains why a role still held by someone can't go", async () => {
    vi.mocked(rolesApi.deleteRole).mockRejectedValueOnce(
      new ApiError(409, {
        ROLE_IN_USE: "Give its holders another role first.",
      }),
    );
    const { controller } = mountController(useRolesController);
    controller.askDelete(viewerRole);
    await controller.confirmDelete();
    expect(controller.deleting.value).toStrictEqual(viewerRole);
    expect(controller.deleteError.value).toBe(
      "Give its holders another role first.",
    );
  });

  it("does nothing on confirm with no role picked", async () => {
    const { controller } = mountController(useRolesController);
    await controller.confirmDelete();
    expect(rolesApi.deleteRole).not.toHaveBeenCalled();
    expect(controller.deleteError.value).toBeNull();
    expect(controller.deleteBusy.value).toBe(false);
  });

  it("keeps the dialog open while a delete runs", async () => {
    let finish!: () => void;
    vi.mocked(rolesApi.deleteRole).mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    const { controller } = mountController(useRolesController);
    controller.askDelete(viewerRole);
    const running = controller.confirmDelete();
    controller.cancelDelete();
    expect(controller.deleting.value).toStrictEqual(viewerRole);
    finish();
    await running;
    expect(controller.deleting.value).toBeNull();
  });

  it("says nothing when the reauthentication is cancelled", async () => {
    vi.mocked(rolesApi.deleteRole).mockRejectedValueOnce(
      new DOMException("Cancelled.", "AbortError"),
    );
    const { controller } = mountController(useRolesController);
    controller.askDelete(viewerRole);
    await controller.confirmDelete();
    expect(controller.deleteError.value).toBeNull();
  });

  it("keeps showing roles when a reload fails", async () => {
    const { controller } = mountController(useRolesController);
    await settle();
    vi.mocked(rolesApi.fetchRoles).mockRejectedValueOnce(
      new ApiError(503, { UNAVAILABLE: "The server is busy." }),
    );
    await controller.load();
    expect(controller.rows.value).toHaveLength(4);
    expect(controller.error.value).toBe("The server is busy.");
  });
});
