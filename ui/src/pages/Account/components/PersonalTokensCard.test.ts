import { createApp, h, nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as tokensApi from "~/services/personal-tokens.api";
import * as projectsApi from "~/services/projects.api";
import * as environmentsApi from "~/services/environments.api";
import { useAuthStore } from "~/stores/auth.store";
import { installQueryLayer } from "~/tests/pinia";
import { settle, signInAs, tokenFixture } from "~/tests/people";
import PersonalTokensCard from "./PersonalTokensCard.vue";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
const { copyText } = vi.hoisted(() => ({ copyText: vi.fn() }));

vi.mock("~/utils/clipboard", () => ({ copyText }));
vi.mock("~/services/personal-tokens.api");
vi.mock("~/services/projects.api");
vi.mock("~/services/environments.api");
vi.mock("~/services/roles.api");

let app: ReturnType<typeof createApp> | null = null;

function signInAsMaya(tokenScope: "data" | "audit" = "data"): void {
  signInAs(["tokens.personal"], { adminId: "usr_maya", role: "member" });
  Object.assign(useAuthStore().session!, {
    roleName: "Member",
    maxLevel: "project_manager",
    tokenScope,
  });
}

async function mountCard(): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(PersonalTokensCard) });
  installQueryLayer(app);
  app.config.globalProperties.$router = { push } as never;
  app.mount(host);
  await settle();
  await settle();
  return host;
}

function button(text: string): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === text,
  );
}

async function pick(item: string): Promise<void> {
  document
    .querySelector<HTMLButtonElement>(
      'button[aria-label="Actions for ci-deploy"]',
    )!
    .click();
  await nextTick();
  button(item)!.click();
  await settle();
}

beforeEach(() => {
  vi.mocked(tokensApi.listPersonalTokens).mockResolvedValue([tokenFixture()]);
  vi.mocked(tokensApi.revokePersonalToken).mockResolvedValue(tokenFixture());
  vi.mocked(projectsApi.listProjects).mockResolvedValue([]);
  vi.mocked(environmentsApi.listEnvironments).mockResolvedValue([]);
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("PersonalTokensCard", () => {
  it("says there are no live tokens", async () => {
    signInAsMaya();
    vi.mocked(tokensApi.listPersonalTokens).mockResolvedValue([]);
    const host = await mountCard();

    expect(host.textContent).toContain("Create one for a script or an agent");
  });

  it("says when the tokens can't load", async () => {
    signInAsMaya();
    vi.mocked(tokensApi.listPersonalTokens).mockRejectedValue(
      new Error("offline"),
    );
    const host = await mountCard();

    expect(host.textContent).toContain("offline");
  });

  it("revokes a token after confirming", async () => {
    signInAsMaya();
    const host = await mountCard();

    expect(
      host.querySelectorAll('[data-testid="personal-token-row"]'),
    ).toHaveLength(1);
    await pick("Revoke token");
    expect(document.body.textContent).toContain("Revoke this token?");
    const confirm = Array.from(document.querySelectorAll("button")).filter(
      (candidate) => candidate.textContent?.trim() === "Revoke token",
    );
    confirm[confirm.length - 1]!.click();
    await settle();
    expect(tokensApi.revokePersonalToken).toHaveBeenCalledWith("me", "pat_1");
  });

  it("closes the revoke confirmation on Cancel", async () => {
    signInAsMaya();
    await mountCard();
    await pick("Revoke token");
    const dialog = () => document.querySelector('[role="dialog"]');
    expect(dialog()).toBeInstanceOf(HTMLElement);

    button("Cancel")!.click();
    await settle();
    expect(dialog()).toBeNull();
    expect(tokensApi.revokePersonalToken).not.toHaveBeenCalled();
  });

  it("creates a token and shows it once", async () => {
    signInAsMaya();
    vi.mocked(tokensApi.createPersonalToken).mockResolvedValue({
      token: tokenFixture({ id: "pat_new", name: "laptop", expiresAt: null }),
      plaintextToken: "dop_pat_laptop",
    });
    const host = await mountCard();

    host
      .querySelector<HTMLButtonElement>('[data-testid="new-personal-token"]')!
      .click();
    await settle();
    document
      .querySelector<HTMLButtonElement>(
        '[data-testid="personal-token-submit"]',
      )!
      .click();
    await settle();

    expect(
      document.querySelector<HTMLInputElement>('[data-testid="one-time-token"]')
        ?.value,
    ).toBe("dop_pat_laptop");
    Array.from(document.querySelectorAll("button"))
      .find((candidate) => candidate.textContent?.includes("I've stored it"))!
      .click();
    await settle();
    expect(document.querySelector('[data-testid="one-time-token"]')).toBeNull();
  });

  it("closes New token on Cancel", async () => {
    signInAsMaya();
    const host = await mountCard();
    host
      .querySelector<HTMLButtonElement>('[data-testid="new-personal-token"]')!
      .click();
    await settle();

    button("Cancel")!.click();
    await settle();
    expect(
      document.querySelector('[data-testid="personal-token-dialog"]'),
    ).toBeNull();
  });

  it("marks each audit token as reading the audit log", async () => {
    signInAsMaya("audit");
    const host = await mountCard();

    const row = host.querySelector('[data-testid="personal-token-row"]');
    expect(row?.textContent).toContain("audit log");
  });

  it("shows how to pull events with an audit token", async () => {
    signInAsMaya("audit");
    const host = await mountCard();

    expect(
      host.querySelector('[data-testid="audit-token-usage"]')?.textContent,
    ).toContain("/api/v1/audit-events");
  });

  it("says an audit token's name was copied", async () => {
    signInAsMaya("audit");
    copyText.mockResolvedValueOnce(true);
    const host = await mountCard();

    await pick("Copy name");

    expect(host.textContent).toContain("Copied ci-deploy.");
  });

  it("says when copying an audit token's name fails", async () => {
    signInAsMaya("audit");
    copyText.mockResolvedValueOnce(false);
    const host = await mountCard();

    await pick("Copy name");

    expect(host.textContent).toContain("Copy failed.");
  });

  it("opens your activity from an audit token", async () => {
    signInAsMaya("audit");
    await mountCard();

    await pick("Activity");

    expect(push).toHaveBeenCalledWith({
      name: "audit",
      query: { actor: "usr_maya" },
    });
  });

  it("suggests what an audit token is for when there are none", async () => {
    signInAsMaya("audit");
    vi.mocked(tokensApi.listPersonalTokens).mockResolvedValue([]);
    const host = await mountCard();

    expect(host.textContent).toContain("whatever pulls the audit log");
  });

  it("shows a created audit token with the audit log as its scope", async () => {
    signInAsMaya("audit");
    vi.mocked(tokensApi.createPersonalToken).mockResolvedValue({
      token: tokenFixture({ id: "pat_audit", scopeType: "audit" }),
      plaintextToken: "dop_pat_audit",
    });
    const host = await mountCard();

    host
      .querySelector<HTMLButtonElement>('[data-testid="new-personal-token"]')!
      .click();
    await settle();
    document
      .querySelector<HTMLButtonElement>(
        '[data-testid="personal-token-submit"]',
      )!
      .click();
    await settle();

    expect(document.body.textContent).toContain("The audit log you see");
  });
});
