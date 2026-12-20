import { createApp, h, type Component } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as agentsApi from "~/services/agents.api";
import { installQueryLayer } from "~/tests/pinia";
import { agentRole, settle, signInAs } from "~/tests/people";
import AddAgentDialog from "./AddAgentDialog.vue";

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

describe("AddAgentDialog", () => {
  it("asks for a name before adding", async () => {
    await mount(AddAgentDialog, { open: true, role: agentRole });

    button("Add agent")!.click();
    await settle();
    expect(document.body.textContent).toContain("Name the agent after");
  });

  it("shows why the agent could not be added", async () => {
    vi.mocked(agentsApi.createAgent).mockRejectedValue(new Error("busy"));
    await mount(AddAgentDialog, { open: true, role: agentRole });

    type('input[name="agentName"]', "ci-bot");
    button("Add agent")!.click();
    await settle();
    expect(document.body.textContent).toContain("busy");
  });
});
