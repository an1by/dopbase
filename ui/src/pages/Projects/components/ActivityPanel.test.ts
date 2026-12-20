/* eslint-disable vue/one-component-per-file */
import { createApp, defineComponent, h, nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as auditApi from "~/services/audit.api";
import type { AuditEvent } from "~/services/audit.api";
import type { Environment } from "~/services";
import { installQueryLayer } from "~/tests/pinia";
import { settle } from "~/tests/people";
import ActivityPanel from "./ActivityPanel.vue";

vi.mock("~/services/audit.api");

const prod: Environment = {
  id: "env_prod",
  projectId: "prj_pay",
  projectName: "payments",
  name: "prod",
  protected: true,
  createdAt: "",
  updatedAt: "",
};

function event(overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    id: "aud_1",
    actorType: "admin",
    actorId: "usr_1",
    actorLabel: "maya@dopbase.com",
    action: "secret.revealed",
    projectId: "prj_pay",
    environmentId: "env_prod",
    resourceType: "secret",
    resourceId: "STRIPE_KEY",
    ipAddress: null,
    metadata: {},
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

let app: ReturnType<typeof createApp> | null = null;

async function mountPanel(
  environment: Environment | null = prod,
): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({
    render: () =>
      h(ActivityPanel, {
        projectId: "prj_pay",
        projectName: "payments",
        environment,
        environments: [prod],
      }),
  });
  installQueryLayer(app);
  app.component(
    "RouterLink",
    defineComponent({
      props: { to: { type: [Object, String], required: true } },
      setup(_, { slots }) {
        return () => h("a", { href: "#" }, slots.default?.());
      },
    }),
  );
  app.mount(host);
  await settle();
  await settle();
  return host;
}

function button(host: HTMLElement, text: string): HTMLButtonElement {
  return Array.from(host.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === text,
  )!;
}

function wideButton(host: HTMLElement): HTMLButtonElement | null {
  return host.querySelector<HTMLButtonElement>(
    'button[aria-label="Show the whole project"]',
  );
}

function clearButton(
  host: HTMLElement,
  field: "action" | "actor",
): HTMLButtonElement | null {
  return host.querySelector<HTMLButtonElement>(
    `button[aria-label="Clear the ${field} filter"]`,
  );
}

function lastRequest(): auditApi.AuditQuery {
  return vi.mocked(auditApi.listAuditEvents).mock.lastCall![0];
}

async function type(
  host: HTMLElement,
  label: "Action" | "Actor",
  text: string,
  end: "enter" | "blur" | "escape",
): Promise<void> {
  button(host, label).click();
  await settle();
  const input = host.querySelector<HTMLInputElement>(
    `input[aria-label="${label}"]`,
  )!;
  input.value = text;
  input.dispatchEvent(new Event("input"));
  if (end === "blur") input.dispatchEvent(new Event("blur"));
  else
    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: end === "enter" ? "Enter" : "Escape",
      }),
    );
  await settle();
}

beforeEach(() => {
  vi.mocked(auditApi.listAuditEvents).mockReset();
  vi.mocked(auditApi.listAuditEvents).mockResolvedValue({
    items: [
      event(),
      event({
        id: "aud_2",
        environmentId: null,
        actorLabel: null,
        actorType: "runner",
        metadata: { name: "deploy" },
      }),
    ],
    nextCursor: null,
  });
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("ActivityPanel", () => {
  it("lists events, with project-wide ones under Project", async () => {
    const host = await mountPanel();

    const rows = host.querySelectorAll('[data-testid="activity-row"]');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).not.toContain("Project");
    expect(rows[1]?.textContent).toContain("runner");
    expect(rows[1]?.textContent).toContain("Project");
  });

  it("widens to the whole project when the environment chip is removed", async () => {
    const host = await mountPanel();

    wideButton(host)!.click();
    await settle();

    expect(wideButton(host)).toBeNull();
    expect(lastRequest().environmentId).toBeUndefined();
  });

  it("narrows back to the environment from its chip", async () => {
    const host = await mountPanel();
    wideButton(host)!.click();
    await nextTick();

    button(host, "Only prod").click();
    await nextTick();

    expect(wideButton(host)).not.toBeNull();
    expect(button(host, "Only prod")).toBeUndefined();
  });

  it("adds the action filter on Enter", async () => {
    const host = await mountPanel(null);

    await type(host, "Action", "secret.updated", "enter");

    expect(clearButton(host, "action")).not.toBeNull();
    expect(lastRequest().action).toBe("secret.updated");
  });

  it("adds the actor filter when the field loses focus", async () => {
    const host = await mountPanel(null);

    await type(host, "Actor", " lead@dopbase.com ", "blur");

    expect(host.textContent).toContain("actor: lead@dopbase.com");
    expect(lastRequest().actor).toBe("lead@dopbase.com");
  });

  it("drops what was typed when Escape closes the field", async () => {
    const host = await mountPanel(null);

    await type(host, "Actor", "lead@dopbase.com", "escape");

    expect(host.querySelector('input[aria-label="Actor"]')).toBeNull();
    expect(clearButton(host, "actor")).toBeNull();
  });

  it.each([
    ["action", "Action"],
    ["actor", "Actor"],
  ] as const)("clears the %s filter", async (field, label) => {
    const host = await mountPanel(null);
    await type(host, label, "secret.updated", "enter");

    clearButton(host, field)!.click();
    await settle();

    expect(clearButton(host, field)).toBeNull();
    expect(button(host, label)).toBeDefined();
  });

  it("loads more events", async () => {
    vi.mocked(auditApi.listAuditEvents)
      .mockResolvedValueOnce({ items: [event()], nextCursor: "c2" })
      .mockResolvedValueOnce({
        items: [event({ id: "aud_3" })],
        nextCursor: null,
      });
    const host = await mountPanel();

    button(host, "Load more").click();
    await settle();
    await settle();

    expect(host.querySelectorAll('[data-testid="activity-row"]')).toHaveLength(
      2,
    );
  });

  it("shows the empty state", async () => {
    vi.mocked(auditApi.listAuditEvents).mockResolvedValue({
      items: [],
      nextCursor: null,
    });
    const host = await mountPanel();

    expect(host.querySelector('[data-testid="activity-table"]')).toBeNull();
    expect(host.querySelector("h3")).not.toBeNull();
  });

  it("shows a skeleton while loading", async () => {
    vi.mocked(auditApi.listAuditEvents).mockReturnValueOnce(
      new Promise(() => {}),
    );
    const host = await mountPanel();
    expect(host.querySelector('[data-testid="activity-skeleton"]')).not.toBe(
      null,
    );
  });

  it("explains a failed load", async () => {
    vi.mocked(auditApi.listAuditEvents).mockRejectedValue(new Error(""));
    const failed = await mountPanel();
    await vi.waitFor(() =>
      expect(failed.textContent).toContain("Could not load the activity."),
    );
  });
});
