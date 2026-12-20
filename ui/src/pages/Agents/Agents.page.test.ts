/* eslint-disable vue/one-component-per-file */
import { createApp, defineComponent, h, nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as agentsApi from "~/services/agents.api";
import * as rolesApi from "~/services/roles.api";
import * as usersApi from "~/services/users.api";
import { installQueryLayer } from "~/tests/pinia";
import {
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

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("vue-router", () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  useRoute: () => ({ name: "agents", params: {}, query: {} }),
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

import AgentsPage from "./Agents.page.vue";

const deployBot = agentFixture({
  id: "usr_deploy",
  name: "deploy-bot",
  ownerId: "usr_lead",
  ownerEmail: "lead@dopbase.com",
});

let app: ReturnType<typeof createApp> | null = null;

async function mountPage(): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(AgentsPage) });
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

function rowFor(host: HTMLElement, agentName: string): Element | undefined {
  return Array.from(host.querySelectorAll('[data-testid="agent-row"]')).find(
    (row) => row.textContent?.includes(agentName),
  );
}

async function search(host: HTMLElement, text: string): Promise<void> {
  const field = host.querySelector<HTMLInputElement>(
    'input[placeholder="Filter agents"]',
  )!;
  field.value = text;
  field.dispatchEvent(new Event("input"));
  await settle();
}

async function pick(agentName: string, item: string): Promise<void> {
  document
    .querySelector<HTMLButtonElement>(
      `button[aria-label="Actions for ${agentName}"]`,
    )!
    .click();
  await nextTick();
  button(item)!.click();
  await settle();
}

beforeEach(() => {
  signInAs(["users.view", "agents.view", "agents.view_all", "agents.manage"]);
  vi.mocked(usersApi.fetchUsers).mockResolvedValue([maya, lead]);
  vi.mocked(agentsApi.fetchAgents).mockResolvedValue([reviewBot, deployBot]);
  vi.mocked(rolesApi.fetchRoles).mockResolvedValue([
    memberRole,
    agentRole,
    adminRole,
  ]);
  vi.mocked(agentsApi.listAgentTokens).mockImplementation(async (userId) =>
    userId === "usr_bot" ? [tokenFixture()] : [],
  );
  vi.mocked(agentsApi.fetchAgentAccess).mockResolvedValue({
    userId: "usr_bot",
    email: "review-bot",
    roleName: "AI agent",
    maxLevel: "read",
    groups: [],
    grants: [],
  });
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("Agents page", () => {
  it("shows skeletons while the agents load", async () => {
    vi.mocked(agentsApi.fetchAgents).mockReturnValue(new Promise(() => {}));
    const host = await mountPage();

    expect(host.querySelector('[data-testid="agents-loading"]')).toBeInstanceOf(
      HTMLElement,
    );
  });

  it("says when the agents can't load and tries again", async () => {
    vi.mocked(agentsApi.fetchAgents).mockRejectedValue(new Error("down"));
    const host = await mountPage();

    expect(host.textContent).toContain("Could not load AI agents.");
    button("Try again")!.click();
    await settle();
    expect(agentsApi.fetchAgents).toHaveBeenCalledTimes(2);
  });

  it("shows the empty state, not a list, when there are no agents", async () => {
    vi.mocked(agentsApi.fetchAgents).mockResolvedValue([]);
    const host = await mountPage();

    expect(host.querySelector("h3")).toBeInstanceOf(HTMLHeadingElement);
    expect(host.querySelector('[data-testid="agents-no-match"]')).toBeNull();
    expect(host.querySelector('[data-testid="agents-table"]')).toBeNull();
    expect(host.querySelector('[data-testid="agents-cards"]')).toBeNull();
  });

  it("adds an agent and opens it", async () => {
    vi.mocked(agentsApi.createAgent).mockResolvedValue(
      agentFixture({ id: "agt_new", name: "new-bot" }),
    );
    const host = await mountPage();

    host.querySelector<HTMLButtonElement>('[data-testid="add-agent"]')!.click();
    await settle();

    const input = document.querySelector<HTMLInputElement>(
      'input[name="agentName"]',
    )!;
    input.value = "new-bot";
    input.dispatchEvent(new Event("input"));
    document
      .querySelector<HTMLButtonElement>('[data-testid="add-agent-submit"]')!
      .click();
    await settle();
    expect(agentsApi.createAgent).toHaveBeenCalledWith(
      "new-bot",
      "rol_ai_agent",
    );
    expect(push).toHaveBeenCalledWith({
      name: "agent",
      params: { agentId: "agt_new" },
    });
  });

  it("closes Add AI agent on Cancel", async () => {
    const host = await mountPage();
    host.querySelector<HTMLButtonElement>('[data-testid="add-agent"]')!.click();
    await settle();
    expect(
      document.querySelector('[data-testid="add-agent-dialog"]'),
    ).not.toBeNull();

    button("Cancel")!.click();
    await settle();
    expect(
      document.querySelector('[data-testid="add-agent-dialog"]'),
    ).toBeNull();
  });

  it("lists every agent with its token state", async () => {
    const host = await mountPage();

    expect(host.querySelectorAll('[data-testid="agent-row"]')).toHaveLength(2);
    expect(rowFor(host, "deploy-bot")?.textContent).toContain("no token");
  });

  it("narrows the rows to the agents the search matches", async () => {
    const host = await mountPage();

    await search(host, "deploy");

    const rows = host.querySelectorAll('[data-testid="agent-row"]');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.textContent).toContain("deploy-bot");
  });

  it("says no agent matches the filters on phones too", async () => {
    const host = await mountPage();

    await search(host, "nothing-matches");

    const message = host.querySelector('[data-testid="agents-no-match"]');
    expect(message).toBeInstanceOf(HTMLElement);
    expect(message!.closest(".hidden")).toBeNull();
  });

  it("makes a new token for the agent picked in the row menu", async () => {
    vi.mocked(agentsApi.createAgentToken).mockResolvedValue({
      token: tokenFixture({ id: "pat_new", name: "fresh" }),
      plaintextToken: "dop_pat_fresh",
    });
    await mountPage();

    await pick("review-bot", "New token");
    document
      .querySelector<HTMLButtonElement>('[data-testid="agent-token-submit"]')!
      .click();
    await settle();

    expect(agentsApi.createAgentToken).toHaveBeenCalledWith(
      "usr_bot",
      expect.objectContaining({ replaceExisting: true }),
    );
    expect(
      document.querySelector<HTMLInputElement>('[data-testid="one-time-token"]')
        ?.value,
    ).toBe("dop_pat_fresh");
  });

  it("hides the new token once you say it's stored", async () => {
    vi.mocked(agentsApi.createAgentToken).mockResolvedValue({
      token: tokenFixture({ id: "pat_new", name: "fresh" }),
      plaintextToken: "dop_pat_fresh",
    });
    await mountPage();
    await pick("review-bot", "New token");
    document
      .querySelector<HTMLButtonElement>('[data-testid="agent-token-submit"]')!
      .click();
    await settle();

    Array.from(document.querySelectorAll("button"))
      .find((candidate) => candidate.textContent?.includes("I've stored it"))!
      .click();
    await settle();

    expect(document.querySelector('[data-testid="one-time-token"]')).toBeNull();
  });

  it("closes New token on Cancel", async () => {
    await mountPage();
    await pick("review-bot", "New token");

    button("Cancel")!.click();
    await settle();
    expect(
      document.querySelector('[data-testid="agent-token-dialog"]'),
    ).toBeNull();
  });

  it("transfers the owner from the row menu", async () => {
    vi.mocked(agentsApi.updateAgent).mockResolvedValue(reviewBot);
    await mountPage();

    await pick("review-bot", "Transfer owner");
    expect(
      document.querySelector('[data-testid="transfer-owner-dialog"]'),
    ).not.toBeNull();
    button("Transfer")!.click();
    await settle();
    expect(agentsApi.updateAgent).toHaveBeenCalledWith("usr_bot", {
      ownerId: "usr_lead",
    });
  });

  it("closes Transfer owner on Cancel", async () => {
    await mountPage();
    await pick("review-bot", "Transfer owner");

    button("Cancel")!.click();
    await settle();
    expect(
      document.querySelector('[data-testid="transfer-owner-dialog"]'),
    ).toBeNull();
  });

  it("opens the agent's activity", async () => {
    await mountPage();
    await pick("review-bot", "Activity");
    expect(push).toHaveBeenCalledWith({
      name: "audit",
      query: { actor: "usr_bot" },
    });
  });

  it("revokes the live token after confirming", async () => {
    vi.mocked(agentsApi.revokeAgentToken).mockResolvedValue(undefined as never);
    await mountPage();

    await pick("review-bot", "Revoke token");
    expect(document.body.textContent).toContain("Revoke ci-deploy?");
    button("Revoke token")!.click();
    await settle();
    expect(agentsApi.revokeAgentToken).toHaveBeenCalledWith("usr_bot", "pat_1");
  });

  it("closes the revoke confirmation on Cancel", async () => {
    await mountPage();
    await pick("review-bot", "Revoke token");
    const dialog = () =>
      document.querySelector('[role="dialog"][aria-label="Revoke ci-deploy?"]');
    expect(dialog()).toBeInstanceOf(HTMLElement);

    button("Cancel")!.click();
    await settle();
    expect(dialog()).toBeNull();
    expect(agentsApi.revokeAgentToken).not.toHaveBeenCalled();
  });

  it("asks before deleting an agent and lets you back out", async () => {
    await mountPage();
    await pick("deploy-bot", "Delete agent");
    const dialog = () => document.querySelector('[role="dialog"]');
    expect(dialog()?.getAttribute("aria-label")).toBe("Delete deploy-bot?");

    button("Cancel")!.click();
    await settle();

    expect(dialog()).toBeNull();
    expect(agentsApi.deleteAgent).not.toHaveBeenCalled();
  });

  it("hides the row menus from a member who can't manage agents", async () => {
    signInAs(["agents.view_all"], { adminId: "usr_maya", role: "member" });
    const host = await mountPage();

    expect(host.querySelectorAll('[data-testid="agent-row"]')).toHaveLength(2);
    expect(host.querySelector('button[aria-label^="Actions for"]')).toBeNull();
  });

  it("points a member with personal tokens at them", async () => {
    signInAs(["tokens.personal", "agents.view_all"], {
      adminId: "usr_maya",
      role: "member",
    });
    const host = await mountPage();

    expect(host.querySelectorAll('[data-testid="agent-row"]')).toHaveLength(2);
    expect(
      host.querySelector('[data-testid="personal-token-hint"]'),
    ).toBeInstanceOf(HTMLElement);
  });

  it("doesn't point root at personal tokens, which it has none of", async () => {
    signInAs(["tokens.personal", "agents.view_all"], { role: "root" });
    const host = await mountPage();

    expect(host.querySelectorAll('[data-testid="agent-row"]')).toHaveLength(2);
    expect(
      host.querySelector('[data-testid="personal-token-hint"]'),
    ).toBeNull();
  });

  it("hides Add AI agent from a member who can't create agents", async () => {
    signInAs(["agents.view_all"], { adminId: "usr_maya", role: "member" });
    const host = await mountPage();

    expect(host.querySelectorAll('[data-testid="agent-row"]')).toHaveLength(2);
    expect(host.querySelector('[data-testid="add-agent"]')).toBeNull();
  });
});
