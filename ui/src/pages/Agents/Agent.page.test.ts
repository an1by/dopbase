/* eslint-disable vue/one-component-per-file */
import { createApp, defineComponent, h } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as agentsApi from "~/services/agents.api";
import * as rolesApi from "~/services/roles.api";
import * as usersApi from "~/services/users.api";
import { installQueryLayer } from "~/tests/pinia";
import {
  accessFixture,
  adminRole,
  agentFixture,
  agentRole,
  lead,
  maya,
  memberRole,
  reviewBot,
  settle,
  signInAs,
  tokenFixture,
} from "~/tests/people";

const { route, push, replace } = await vi.hoisted(async () => {
  const { reactive } = await import("vue");
  return {
    route: reactive({
      name: "agent" as string,
      params: { agentId: "usr_bot" } as Record<string, string>,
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

import AgentPage from "./Agent.page.vue";

const botAccess = accessFixture({
  userId: "usr_bot",
  email: "review-bot",
  roleName: "AI agent",
  maxLevel: "read",
  grants: [],
});

let app: ReturnType<typeof createApp> | null = null;

async function mountPage(tab = "agent"): Promise<HTMLElement> {
  route.name = tab;
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(AgentPage) });
  installQueryLayer(app);
  app.config.globalProperties.$router = { push } as never;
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
  return Array.from(document.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === text,
  );
}

function dialog(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[role="dialog"]');
}

function testid<T extends HTMLElement = HTMLElement>(id: string): T | null {
  return document.querySelector<T>(`[data-testid="${id}"]`);
}

beforeEach(() => {
  route.params = { agentId: "usr_bot" };
  signInAs(["users.view", "agents.view", "agents.view_all", "agents.manage"]);
  vi.mocked(agentsApi.fetchAgent).mockResolvedValue(reviewBot);
  vi.mocked(usersApi.fetchUsers).mockResolvedValue([maya, lead]);
  vi.mocked(agentsApi.fetchAgentAccess).mockResolvedValue(botAccess);
  vi.mocked(agentsApi.listAgentTokens).mockResolvedValue([tokenFixture()]);
  vi.mocked(rolesApi.fetchRoles).mockResolvedValue([
    memberRole,
    agentRole,
    adminRole,
  ]);
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("Agent page", () => {
  it("shows skeletons while the agent loads", async () => {
    vi.mocked(agentsApi.fetchAgent).mockReturnValue(new Promise(() => {}));
    await mountPage();

    expect(testid("agent-loading")).toBeInstanceOf(HTMLElement);
  });

  it("says when the agent can't load and tries again", async () => {
    vi.mocked(agentsApi.fetchAgent).mockRejectedValue(new Error("down"));
    const host = await mountPage();

    expect(host.textContent).toContain("down");
    button("Try again")!.click();
    await settle();
    expect(agentsApi.fetchAgent).toHaveBeenCalledTimes(2);
  });

  it("shows the agent's grants on the Access tab", async () => {
    await mountPage();

    expect(testid("access-grants")).toBeInstanceOf(HTMLElement);
    expect(testid("agent-tokens")).toBeNull();
  });

  it("opens the agent's activity", async () => {
    await mountPage();

    button("Activity")!.click();

    expect(push).toHaveBeenCalledWith({
      name: "audit",
      query: { actor: "usr_bot" },
    });
  });

  it("transfers the agent to the new owner", async () => {
    vi.mocked(agentsApi.updateAgent).mockResolvedValue(reviewBot);
    await mountPage();

    testid<HTMLButtonElement>("transfer-owner")!.click();
    await settle();
    expect(testid("transfer-owner-dialog")).not.toBeNull();
    button("Transfer")!.click();
    await settle();
    expect(agentsApi.updateAgent).toHaveBeenCalledWith("usr_bot", {
      ownerId: "usr_lead",
    });
  });

  it("closes Transfer owner on Cancel", async () => {
    await mountPage();
    testid<HTMLButtonElement>("transfer-owner")!.click();
    await settle();

    button("Cancel")!.click();
    await settle();
    expect(testid("transfer-owner-dialog")).toBeNull();
  });

  it("shows no token table while the agent has no token yet", async () => {
    vi.mocked(agentsApi.listAgentTokens).mockResolvedValue([]);
    await mountPage("agent-tokens");

    expect(testid("agent-tokens")).toBeInstanceOf(HTMLElement);
    expect(testid("agent-tokens")!.querySelector("table")).toBeNull();
  });

  const history = Array.from({ length: 12 }, (_, index) =>
    tokenFixture({
      id: `pat_${index}`,
      name: `old-${index}`,
      createdAt: `2026-09-${String(index + 1).padStart(2, "0")}T00:00:00Z`,
      revokedAt: "2026-10-02T00:00:00Z",
    }),
  );
  const tokenRows = () =>
    document.querySelectorAll('[data-testid="agent-token-row"]');

  it("leads the history with a row saying there is no live token", async () => {
    vi.mocked(agentsApi.listAgentTokens).mockResolvedValue(history);
    await mountPage("agent-tokens");

    const first = testid("agent-tokens")!.querySelector("tbody tr");
    expect(first?.getAttribute("data-testid")).toBeNull();
    expect(first?.querySelector('td[colspan="8"]')).toBeInstanceOf(
      HTMLTableCellElement,
    );
  });

  it("folds all but the newest ten past tokens and counts the rest", async () => {
    vi.mocked(agentsApi.listAgentTokens).mockResolvedValue(history);
    await mountPage("agent-tokens");

    expect(tokenRows()).toHaveLength(10);
    expect(testid("agent-token-older")?.textContent).toContain("Show 2 older");
  });

  it("unfolds every past token on Show older", async () => {
    vi.mocked(agentsApi.listAgentTokens).mockResolvedValue(history);
    await mountPage("agent-tokens");

    testid<HTMLButtonElement>("agent-token-older")!.click();
    await settle();

    expect(tokenRows()).toHaveLength(12);
    expect(testid("agent-token-older")?.textContent).toContain("Show fewer");
  });

  it("asks before revoking the live token", async () => {
    await mountPage("agent-tokens");

    button("Revoke")!.click();
    await settle();

    expect(dialog()?.getAttribute("aria-label")).toBe("Revoke ci-deploy?");
    expect(agentsApi.revokeAgentToken).not.toHaveBeenCalled();
  });

  it("revokes the live token once confirmed", async () => {
    vi.mocked(agentsApi.revokeAgentToken).mockResolvedValue(
      tokenFixture({ revokedAt: "2026-10-31T00:00:00Z" }),
    );
    await mountPage("agent-tokens");
    button("Revoke")!.click();
    await settle();

    button("Revoke token")!.click();
    await settle();

    expect(agentsApi.revokeAgentToken).toHaveBeenCalledWith("usr_bot", "pat_1");
    expect(dialog()).toBeNull();
  });

  it("keeps the revoke confirmation open with why it failed", async () => {
    vi.mocked(agentsApi.revokeAgentToken).mockRejectedValue(new Error("nope"));
    await mountPage("agent-tokens");
    button("Revoke")!.click();
    await settle();

    button("Revoke token")!.click();
    await settle();

    expect(dialog()?.textContent).toContain("nope");
  });

  it("closes the revoke confirmation on Cancel", async () => {
    await mountPage("agent-tokens");
    button("Revoke")!.click();
    await settle();
    expect(dialog()).toBeInstanceOf(HTMLElement);

    button("Cancel")!.click();
    await settle();
    expect(dialog()).toBeNull();
    expect(agentsApi.revokeAgentToken).not.toHaveBeenCalled();
  });

  it("makes a new token and shows it once", async () => {
    vi.mocked(agentsApi.createAgentToken).mockResolvedValue({
      token: tokenFixture({ id: "pat_new", name: "fresh", expiresAt: null }),
      plaintextToken: "dop_pat_fresh",
    });
    await mountPage("agent-tokens");

    testid<HTMLButtonElement>("new-agent-token")!.click();
    await settle();
    expect(testid("agent-token-dialog")?.textContent).toContain(
      "This replaces the current token",
    );
    testid<HTMLButtonElement>("agent-token-submit")!.click();
    await settle();

    expect(testid<HTMLInputElement>("one-time-token")?.value).toBe(
      "dop_pat_fresh",
    );
    Array.from(document.querySelectorAll("button"))
      .find((candidate) => candidate.textContent?.includes("I've stored it"))!
      .click();
    await settle();
    expect(testid("one-time-token")).toBeNull();
  });

  it("closes New token on Cancel", async () => {
    await mountPage("agent-tokens");
    testid<HTMLButtonElement>("new-agent-token")!.click();
    await settle();

    button("Cancel")!.click();
    await settle();
    expect(testid("agent-token-dialog")).toBeNull();
  });

  it("disables the agent from the Danger zone", async () => {
    vi.mocked(agentsApi.disableAgent).mockResolvedValue(
      agentFixture({ status: "disabled" }),
    );
    await mountPage("agent-danger");

    expect(testid("agent-danger")?.textContent).toContain("Disable the agent");
    button("Disable agent")!.click();
    await settle();
    button("Disable account")!.click();
    await settle();
    expect(agentsApi.disableAgent).toHaveBeenCalledWith("usr_bot");
  });

  it("turns a disabled agent back on", async () => {
    vi.mocked(agentsApi.fetchAgent).mockResolvedValue(
      agentFixture({ status: "disabled" }),
    );
    vi.mocked(agentsApi.enableAgent).mockResolvedValue(reviewBot);
    const host = await mountPage("agent-danger");

    expect(host.textContent).toContain("Turn the agent back on");
    button("Turn back on")!.click();
    await settle();
    const confirm = Array.from(document.querySelectorAll("button")).filter(
      (candidate) => candidate.textContent?.trim() === "Turn back on",
    );
    confirm[confirm.length - 1]!.click();
    await settle();
    expect(agentsApi.enableAgent).toHaveBeenCalledWith("usr_bot");
  });

  it("deletes the agent once its name is typed, then goes back to the list", async () => {
    vi.mocked(agentsApi.deleteAgent).mockResolvedValue();
    await mountPage("agent-danger");

    testid<HTMLButtonElement>("delete-agent")!.click();
    await settle();
    const word = document.querySelector<HTMLInputElement>(
      'input[placeholder="review-bot"]',
    )!;
    word.value = "review-bot";
    word.dispatchEvent(new Event("input"));
    await settle();
    button("Delete account")!.click();
    await settle();
    expect(agentsApi.deleteAgent).toHaveBeenCalledWith("usr_bot");
    expect(push).toHaveBeenCalledWith({ name: "agents" });
  });

  it("closes the delete confirmation on Cancel", async () => {
    await mountPage("agent-danger");
    testid<HTMLButtonElement>("delete-agent")!.click();
    await settle();
    expect(dialog()?.getAttribute("aria-label")).toBe("Delete review-bot?");

    button("Cancel")!.click();
    await settle();
    expect(dialog()).toBeNull();
    expect(agentsApi.deleteAgent).not.toHaveBeenCalled();
  });

  it("moves someone who can't manage the agent off the Danger zone to Access", async () => {
    signInAs(["agents.view_all"]);
    await mountPage("agent-danger");

    expect(testid("access-grants")).toBeInstanceOf(HTMLElement);
    expect(replace).toHaveBeenCalledWith({
      name: "agent",
      params: { agentId: "usr_bot" },
    });
  });

  it("hides Transfer owner from someone who only sees every agent", async () => {
    signInAs(["agents.view_all"]);
    await mountPage();

    expect(button("Activity")).toBeInstanceOf(HTMLButtonElement);
    expect(testid("transfer-owner")).toBeNull();
  });

  it("shows tokens read-only to someone who only sees every agent", async () => {
    signInAs(["agents.view_all"]);
    await mountPage("agent-tokens");

    expect(
      document.querySelectorAll('[data-testid="agent-token-row"]'),
    ).toHaveLength(1);
    expect(testid("new-agent-token")).toBeNull();
    expect(button("Revoke")).toBeUndefined();
  });
});
