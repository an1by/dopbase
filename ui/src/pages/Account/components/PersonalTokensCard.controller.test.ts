import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshPinia } from "~/tests/pinia";
import { usePersonalTokensCardController } from "./PersonalTokensCard.controller";
import * as tokensApi from "~/services/personal-tokens.api";
import * as projectsApi from "~/services/projects.api";
import * as environmentsApi from "~/services/environments.api";
import * as rolesApi from "~/services/roles.api";
import type { Capability } from "~/services/access.api";
import { ApiError } from "~/services/http.client";
import { useAuthStore } from "~/stores/auth.store";
import { mountController } from "~/tests/mount-controller";
import {
  adminRole,
  memberRole,
  settle,
  signInAs,
  tokenFixture,
} from "~/tests/people";

vi.mock("~/services/personal-tokens.api");
vi.mock("~/services/projects.api");
vi.mock("~/services/environments.api");
vi.mock("~/services/roles.api");

const { copyText } = vi.hoisted(() => ({ copyText: vi.fn() }));
vi.mock("~/utils/clipboard", () => ({ copyText }));

/** maya, a Member: her tokens reach project data. */
function signInAsMember(
  capabilities: Capability[] = ["tokens.personal"],
  tokenScope: "data" | "audit" = "data",
): void {
  signInAs(capabilities, { adminId: "usr_maya", role: "member" });
  Object.assign(useAuthStore().session!, {
    roleName: "Member",
    maxLevel: "project_manager",
    tokenScope,
  });
}

async function mounted() {
  const { controller } = mountController(usePersonalTokensCardController);
  await settle();
  return controller;
}

beforeEach(() => {
  freshPinia();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-28T10:00:00Z"));
  vi.mocked(tokensApi.listPersonalTokens).mockResolvedValue([
    tokenFixture({
      id: "pat_live",
      name: "laptop-agent",
      level: "metadata",
      scopeType: "project",
      scopeLabel: "payments",
      lastUsedAt: "2026-11-28T09:58:00Z",
    }),
    tokenFixture({ id: "pat_revoked", revokedAt: "2026-10-02T00:00:00Z" }),
    tokenFixture({ id: "pat_expired", expiresAt: "2020-01-01T00:00:00Z" }),
  ]);
  vi.mocked(tokensApi.revokePersonalToken).mockResolvedValue(tokenFixture());
  vi.mocked(projectsApi.listProjects).mockResolvedValue([
    { id: "prj_pay", name: "payments", createdAt: "", updatedAt: "" },
  ]);
  vi.mocked(environmentsApi.listEnvironments).mockResolvedValue([]);
  vi.mocked(rolesApi.fetchRoles).mockResolvedValue([adminRole, memberRole]);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("usePersonalTokensCardController", () => {
  it("shows to a member with personal tokens", async () => {
    signInAsMember();
    const controller = await mounted();

    expect(controller.visible.value).toBe(true);
  });

  it("lists only the tokens that are neither revoked nor expired", async () => {
    signInAsMember();
    const controller = await mounted();

    expect(controller.rows.value.map((row) => row.token.id)).toEqual([
      "pat_live",
    ]);
  });

  it("says what each token can do", async () => {
    signInAsMember();
    const controller = await mounted();

    expect(controller.rows.value[0]!.can).toMatchObject({
      label: "Names only",
      filled: 1,
    });
  });

  it("says where each token reaches", async () => {
    signInAsMember();
    const controller = await mounted();

    expect(controller.rows.value[0]!.where).toBe("payments");
  });

  it("says how long ago each token was used", async () => {
    signInAsMember();
    const controller = await mounted();

    expect(controller.rows.value[0]!.lastUsed).toBe("2m ago");
  });

  it("says when each token expires", async () => {
    signInAsMember();
    const controller = await mounted();

    expect(controller.rows.value[0]!.expires).toBe("Jan 1, 2099");
  });

  it("loads the projects a new token may reach", async () => {
    signInAsMember();
    const controller = await mounted();

    expect(controller.projects.value.map((project) => project.id)).toEqual([
      "prj_pay",
    ]);
  });

  it("stays hidden for root", async () => {
    signInAs([], { role: "root" });
    const controller = await mounted();

    expect(controller.visible.value).toBe(false);
    expect(tokensApi.listPersonalTokens).not.toHaveBeenCalled();
  });

  it("stays hidden for roles without personal tokens", async () => {
    signInAsMember([]);
    const controller = await mounted();

    expect(controller.visible.value).toBe(false);
    expect(tokensApi.listPersonalTokens).not.toHaveBeenCalled();
  });

  it("loads no projects for roles whose tokens read the audit log", async () => {
    signInAsMember(["tokens.personal", "audit.read_all"], "audit");
    const controller = await mounted();

    expect(controller.auditOnly.value).toBe(true);
    expect(projectsApi.listProjects).not.toHaveBeenCalled();
    expect(environmentsApi.listEnvironments).not.toHaveBeenCalled();
  });

  it("caps tokens at Write and a year when your role's limits are hidden", async () => {
    signInAsMember();
    const controller = await mounted();

    expect(rolesApi.fetchRoles).not.toHaveBeenCalled();
    expect(controller.limits.value).toEqual({ level: "write", days: 365 });
  });

  it("takes the token limits from your role when you can see roles", async () => {
    signInAsMember(["tokens.personal", "users.view"]);
    vi.mocked(rolesApi.fetchRoles).mockResolvedValue([
      { ...memberRole, tokenMaxLevel: "metadata", tokenMaxTtlDays: 30 },
    ]);
    const controller = await mounted();

    expect(controller.limits.value).toEqual({ level: "metadata", days: 30 });
  });

  it("never offers more than your deepest access", async () => {
    signInAsMember();
    useAuthStore().session!.maxLevel = "read";
    const controller = await mounted();

    expect(controller.limits.value.level).toBe("read");
  });

  const made = {
    token: tokenFixture({ id: "pat_new" }),
    plaintextToken: "dop_pat_x",
  };

  it("closes the dialog once a token is made", async () => {
    signInAsMember();
    const controller = await mounted();
    controller.dialogOpen.value = true;

    controller.tokenCreated(made);

    expect(controller.dialogOpen.value).toBe(false);
  });

  it("keeps a created token's plaintext to show once", async () => {
    signInAsMember();
    const controller = await mounted();

    controller.tokenCreated(made);
    await settle();

    expect(controller.created.value?.plaintextToken).toBe("dop_pat_x");
  });

  it("lists a created token once it is made", async () => {
    signInAsMember();
    const controller = await mounted();
    vi.mocked(tokensApi.listPersonalTokens).mockResolvedValue([made.token]);

    controller.tokenCreated(made);
    await settle();

    expect(controller.rows.value.map((row) => row.token.id)).toEqual([
      "pat_new",
    ]);
  });

  it("forgets a created token once you say it's stored", async () => {
    signInAsMember();
    const controller = await mounted();
    controller.tokenCreated(made);

    controller.acknowledge();

    expect(controller.created.value).toBeNull();
  });

  it("revokes a token only after you confirm", async () => {
    signInAsMember();
    const controller = await mounted();
    const token = controller.rows.value[0].token;

    controller.askRevoke(token);
    expect(tokensApi.revokePersonalToken).not.toHaveBeenCalled();
    await controller.confirmRevoke();

    expect(tokensApi.revokePersonalToken).toHaveBeenCalledWith(
      "me",
      "pat_live",
    );
    expect(controller.revoking.value).toBeNull();
    expect(tokensApi.listPersonalTokens).toHaveBeenCalledTimes(2);
  });

  it("keeps the confirmation open with the reason when revoking fails", async () => {
    signInAsMember();
    vi.mocked(tokensApi.revokePersonalToken).mockRejectedValue(
      new ApiError(404, { TOKEN_NOT_FOUND: "That token is gone." }),
    );
    const controller = await mounted();
    controller.askRevoke(controller.rows.value[0].token);

    await controller.confirmRevoke();

    expect(controller.revoking.value?.id).toBe("pat_live");
    expect(controller.revokeError.value).toBe("That token is gone.");
    controller.cancelRevoke();
    expect(controller.revoking.value).toBeNull();
  });

  it("copies a token's name and says so", async () => {
    signInAsMember(["tokens.personal"], "audit");
    copyText.mockResolvedValue(true);
    const controller = await mounted();

    await controller.copyName(tokenFixture({ name: "splunk-forwarder" }));

    expect(copyText).toHaveBeenCalledWith("splunk-forwarder");
    expect(controller.notice.value).toBe("Copied splunk-forwarder.");
  });

  it("says when copying a token's name fails", async () => {
    signInAsMember(["tokens.personal"], "audit");
    copyText.mockResolvedValue(false);
    const controller = await mounted();

    await controller.copyName(tokenFixture({ name: "splunk-forwarder" }));

    expect(controller.notice.value).toBeNull();
    expect(controller.error.value).toBe(
      "Copy failed. Select the name and copy it.",
    );
  });

  it("links to your activity, where your tokens' requests are recorded", async () => {
    signInAsMember(["tokens.personal"], "audit");
    const controller = await mounted();

    expect(controller.activity.value).toEqual({
      name: "audit",
      query: { actor: "usr_maya" },
    });
  });

  it("shows how a collector pulls events from this server", async () => {
    signInAsMember(["tokens.personal"], "audit");
    const controller = await mounted();

    expect(controller.pullCommand.value).toContain(
      `${window.location.origin}/api/v1/audit-events`,
    );
    expect(controller.pullCommand.value).toContain(
      'Authorization: Bearer $DOPBASE_TOKEN"',
    );
  });
});

describe("usePersonalTokensCardController edges", () => {
  it("waits for places before listing the tokens", async () => {
    signInAsMember();
    vi.mocked(projectsApi.listProjects).mockReturnValueOnce(
      new Promise(() => {}),
    );
    const controller = await mounted();
    expect(controller.tokens.value).toBeNull();
  });

  it("reloads the places on retry", async () => {
    signInAsMember();
    const controller = await mounted();
    await controller.load();
    expect(projectsApi.listProjects).toHaveBeenCalledTimes(2);
  });

  it("reloads only tokens for audit-only roles", async () => {
    signInAsMember(["tokens.personal"], "audit");
    const controller = await mounted();
    await controller.load();
    expect(tokensApi.listPersonalTokens).toHaveBeenCalledTimes(2);
    expect(projectsApi.listProjects).not.toHaveBeenCalled();
  });

  it("says Never for a token without an expiry", async () => {
    signInAsMember();
    vi.mocked(tokensApi.listPersonalTokens).mockResolvedValue([
      tokenFixture({ expiresAt: null }),
    ]);
    const controller = await mounted();
    expect(controller.rows.value[0].expires).toBe("Never");
  });

  it("does nothing when no token is being revoked", async () => {
    signInAsMember();
    const controller = await mounted();

    await controller.confirmRevoke();

    expect(tokensApi.revokePersonalToken).not.toHaveBeenCalled();
    expect(controller.revokeError.value).toBeNull();
  });

  it("sends one revoke when confirm is pressed twice", async () => {
    signInAsMember();
    let finish!: () => void;
    vi.mocked(tokensApi.revokePersonalToken).mockReturnValueOnce(
      new Promise((resolve) => (finish = () => resolve(tokenFixture()))),
    );
    const controller = await mounted();
    controller.askRevoke(controller.rows.value[0].token);

    const first = controller.confirmRevoke();
    await controller.confirmRevoke();
    finish();
    await first;

    expect(tokensApi.revokePersonalToken).toHaveBeenCalledTimes(1);
  });

  it("ignores cancel while the revoke is still in flight", async () => {
    signInAsMember();
    let finish!: () => void;
    vi.mocked(tokensApi.revokePersonalToken).mockReturnValueOnce(
      new Promise((resolve) => (finish = () => resolve(tokenFixture()))),
    );
    const controller = await mounted();
    controller.askRevoke(controller.rows.value[0].token);

    const confirming = controller.confirmRevoke();
    controller.cancelRevoke();

    expect(controller.revoking.value?.id).toBe("pat_live");
    finish();
    await confirming;
  });

  it("stays quiet when the password check is cancelled", async () => {
    signInAsMember();
    vi.mocked(tokensApi.revokePersonalToken).mockRejectedValueOnce(
      new DOMException("stop", "AbortError"),
    );
    const controller = await mounted();
    controller.askRevoke(controller.rows.value[0].token);

    await controller.confirmRevoke();

    expect(controller.revokeError.value).toBeNull();
  });

  it("reports a revoke that timed out", async () => {
    signInAsMember();
    vi.mocked(tokensApi.revokePersonalToken).mockRejectedValueOnce(
      new DOMException("late", "TimeoutError"),
    );
    const controller = await mounted();
    controller.askRevoke(controller.rows.value[0].token);

    await controller.confirmRevoke();

    expect(controller.revokeError.value).toBe("late");
  });
});
