import { createApp, h, type Component } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as agentsApi from "~/services/agents.api";
import { installQueryLayer } from "~/tests/pinia";
import {
  adminRole,
  lead,
  maya,
  memberRole,
  reviewBot,
  settle,
  signInAs,
} from "~/tests/people";
import TransferOwnerDialog from "./TransferOwnerDialog.vue";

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

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("TransferOwnerDialog", () => {
  it("disables Transfer when nobody else could own the agent", async () => {
    await mount(TransferOwnerDialog, {
      open: true,
      agent: reviewBot,
      people: [maya],
      roles: [memberRole],
    });

    expect(document.body.textContent).toContain("Transfer review-bot");
    expect(button("Transfer")!.disabled).toBe(true);
  });

  it("shows why the transfer failed", async () => {
    vi.mocked(agentsApi.updateAgent).mockRejectedValue(new Error("refused"));
    await mount(TransferOwnerDialog, {
      open: true,
      agent: reviewBot,
      people: [maya, lead],
      roles: [memberRole, adminRole],
    });

    button("Transfer")!.click();
    await settle();

    expect(agentsApi.updateAgent).toHaveBeenCalledWith("usr_bot", {
      ownerId: "usr_lead",
    });
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      "refused",
    );
  });
});
