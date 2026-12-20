import { createApp, h, type Component } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as agentsApi from "~/services/agents.api";
import { installQueryLayer } from "~/tests/pinia";
import {
  agentRole,
  grantFixture,
  reviewBot,
  settle,
  signInAs,
} from "~/tests/people";
import AgentTokenDialog from "./AgentTokenDialog.vue";

vi.mock("~/services/agents.api");

let app: ReturnType<typeof createApp> | null = null;

async function mount(
  component: Component,
  props: Record<string, unknown>,
): Promise<void> {
  signInAs(["agents.view", "agents.manage"]);
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(component, props) });
  installQueryLayer(app);
  app.mount(host);
  await settle();
}

function button(text: string): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === text,
  );
}

function type(selector: string, value: string): void {
  const input = document.querySelector<HTMLInputElement>(selector)!;
  input.value = value;
  input.dispatchEvent(new Event("input"));
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("AgentTokenDialog", () => {
  const grants = [
    grantFixture({ principalId: "usr_bot", level: "read" }),
    grantFixture({
      id: "grt_prod",
      principalId: "usr_bot",
      scopeType: "environment",
      scopeId: "env_prod",
      scopeLabel: "payments/prod",
      level: "read",
    }),
  ];

  it("notes what Write allows once Write is picked", async () => {
    await mount(AgentTokenDialog, {
      open: true,
      agent: reviewBot,
      role: agentRole,
      grants,
      current: null,
    });
    const note = () =>
      document.querySelector('[data-testid="agent-token-write-note"]');
    expect(note()).toBeNull();

    const write = Array.from(
      document.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
    ).find((input) => input.value === "write")!;
    write.dispatchEvent(new Event("change"));
    await settle();

    expect(note()).toBeInstanceOf(HTMLElement);
  });

  it("refuses custom days past what the agent's role allows", async () => {
    await mount(AgentTokenDialog, {
      open: true,
      agent: reviewBot,
      role: agentRole,
      grants,
      current: null,
    });

    document.querySelector<HTMLButtonElement>('[data-value="custom"]')!.click();
    await settle();
    type('input[type="number"]', "120");
    button("Create token")!.click();
    await settle();

    expect(document.body.textContent).toContain(
      "Their role allows at most 90 days.",
    );
    expect(agentsApi.createAgentToken).not.toHaveBeenCalled();
  });

  it("says why the name is refused", async () => {
    await mount(AgentTokenDialog, {
      open: true,
      agent: reviewBot,
      role: agentRole,
      grants,
      current: null,
    });

    type('input[name="tokenName"]', "Bad Name");
    button("Create token")!.click();
    await settle();

    expect(document.body.textContent).toContain("Use lowercase letters");
    expect(agentsApi.createAgentToken).not.toHaveBeenCalled();
  });

  it("shows the server's reason when the token can't be made", async () => {
    vi.mocked(agentsApi.createAgentToken).mockRejectedValue(new Error("full"));
    await mount(AgentTokenDialog, {
      open: true,
      agent: reviewBot,
      role: agentRole,
      grants,
      current: null,
    });

    type('input[name="tokenName"]', "good-name");
    button("Create token")!.click();
    await settle();

    expect(document.body.textContent).toContain("full");
  });
});
