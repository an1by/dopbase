/* eslint-disable vue/one-component-per-file */
import { createApp, defineComponent, h } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as auditApi from "~/services/audit.api";
import * as projectsApi from "~/services/projects.api";
import * as environmentsApi from "~/services/environments.api";
import { freshPinia, installQueryLayer } from "~/tests/pinia";
import { settle, signInAs } from "~/tests/people";

const { route, router } = vi.hoisted(() => ({
  route: { query: {} as Record<string, string> },
  router: { replace: vi.fn() },
}));
vi.mock("vue-router", () => ({
  useRoute: () => route,
  useRouter: () => router,
}));
vi.mock("~/services/audit.api");
vi.mock("~/services/projects.api");
vi.mock("~/services/environments.api");
vi.mock("~/services/users.api");
vi.mock("~/services/agents.api");
vi.mock("~/layouts", async () => {
  const { defineComponent, h: render } = await import("vue");
  return {
    DashboardLayout: defineComponent({
      setup(_, { slots }) {
        return () => render("div", slots.default?.());
      },
    }),
  };
});

import AuditPage from "./Audit.page.vue";

const event: auditApi.AuditEvent = {
  id: "aud_1",
  actorType: "personal_token",
  actorId: "usr_maya",
  actorLabel: "maya@dopbase.com",
  action: "secret.revealed",
  projectId: "prj_1",
  environmentId: "env_1",
  resourceType: "secret",
  resourceId: "STRIPE_WEBHOOK_SECRET",
  ipAddress: "203.0.113.24",
  metadata: {},
  createdAt: "2026-09-26T10:15:30.123Z",
  seq: 4812,
  recordHash: "9f2c00a71e",
};

const verified: auditApi.ChainVerifyReport = {
  ok: true,
  records: 4812,
  headSeq: 4812,
  headHash: "9f2c00a71e",
  legacy: 0,
  unsequenced: 0,
  prunedSeq: null,
  broken: null,
};

const brokenChain: auditApi.ChainVerifyReport = {
  ...verified,
  ok: false,
  records: 4000,
  broken: { seq: 4001, id: "aud_x", reason: "record hash mismatch" },
};

/** An event with nothing optional: no sequence, place, credential or origin. */
const bare: auditApi.AuditEvent = {
  ...event,
  actorType: "admin",
  projectId: null,
  environmentId: null,
  ipAddress: null,
  seq: null,
  recordHash: null,
};

let app: ReturnType<typeof createApp> | null = null;

async function mountPage(
  items: auditApi.AuditEvent[] = [event],
): Promise<HTMLElement> {
  vi.mocked(auditApi.listAuditEvents).mockResolvedValue({
    items,
    nextCursor: null,
  });
  return mountWithFeed();
}

/** Mounts with whatever listAuditEvents is already set to answer. */
async function mountWithFeed(): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(AuditPage) });
  app.component(
    "RouterLink",
    defineComponent({
      setup(_, { slots }) {
        return () => h("a", { href: "#" }, slots.default?.());
      },
    }),
  );
  installQueryLayer(app);
  app.mount(host);
  await settle();
  return host;
}

function byTestId(id: string): HTMLElement | null {
  return document.body.querySelector(`[data-testid='${id}']`);
}

function buttonNamed(label: string): HTMLButtonElement {
  return document.body.querySelector<HTMLButtonElement>(
    `button[aria-label='${label}']`,
  )!;
}

function buttonWithText(text: string): HTMLButtonElement {
  return Array.from(document.body.querySelectorAll("button")).find(
    (button) => button.textContent?.trim() === text,
  )!;
}

async function openRow(): Promise<void> {
  byTestId("audit-row")!.click();
  await settle();
}

async function pickFromChip(chip: string, item: string): Promise<void> {
  buttonNamed(`Filter by ${chip}`).click();
  await settle();
  Array.from(
    document.body.querySelectorAll<HTMLButtonElement>("[role='menuitem']"),
  )
    .find((option) => option.textContent?.trim() === item)!
    .click();
  await settle();
}

beforeEach(() => {
  freshPinia();
  route.query = {};
  signInAs(["audit.read", "audit.verify"]);
  vi.mocked(auditApi.verifyAuditChain).mockResolvedValue(verified);
  vi.mocked(projectsApi.listProjects).mockResolvedValue([
    { id: "prj_1", name: "payments", createdAt: "", updatedAt: "" },
  ]);
  vi.mocked(environmentsApi.listEnvironments).mockResolvedValue([
    {
      id: "env_1",
      projectId: "prj_1",
      projectName: "payments",
      name: "prod",
      createdAt: "",
      updatedAt: "",
    },
  ]);
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("AuditPage", () => {
  it("shows the actor with the credential and where, each in its own cell", async () => {
    await mountPage();
    const cells = byTestId("audit-row")!.querySelectorAll("td");

    expect(cells[2]?.textContent).toContain("maya@dopbase.com");
    expect(cells[2]?.textContent).toContain("via personal token");
    expect(cells[3]?.textContent?.trim()).toBe("payments/prod");
  });

  it("shows the actor from the address as an applied chip", async () => {
    route.query = { actor: "usr_maya" };
    await mountPage();

    expect(byTestId("filter-chip")?.textContent).toContain("maya@dopbase.com");
  });

  it("opens the event in a drawer with its credential, secret and origin", async () => {
    await mountPage();
    await openRow();

    const drawer = byTestId("audit-event")!;
    expect(drawer.textContent).toContain("Event #4812");
    expect(drawer.textContent).toContain("personal token");
    expect(drawer.textContent).toContain("STRIPE_WEBHOOK_SECRET");
    expect(drawer.textContent).toContain("203.0.113.24");
  });

  it("draws the chain line in the warning tone when the chain is broken", async () => {
    vi.mocked(auditApi.verifyAuditChain).mockResolvedValue(brokenChain);
    await mountPage();
    await openRow();

    const line = byTestId("audit-chain")!;
    expect(line.className).toContain("bg-crit/15");
    expect(line.className).not.toContain("bg-ok/15");
  });

  it("hides Verify chain from a role that can't verify it", async () => {
    signInAs(["audit.read"]);
    await mountPage();

    expect(byTestId("verify-chain")).toBeNull();
  });

  it("checks the chain from the Verify chain button", async () => {
    await mountPage();

    byTestId("verify-chain")!.click();
    await settle();

    expect(auditApi.verifyAuditChain).toHaveBeenCalledTimes(1);
    expect(byTestId("chain-summary")?.textContent).toContain(
      "Chain verified up to #4812.",
    );
  });

  it.each([
    { name: "verified", report: verified, role: "status" },
    { name: "broken", report: brokenChain, role: "alert" },
  ])("sums up a $name chain with the $role role", async ({ report, role }) => {
    vi.mocked(auditApi.verifyAuditChain).mockResolvedValue(report);
    await mountPage();

    byTestId("verify-chain")!.click();
    await settle();

    expect(byTestId("chain-summary")?.getAttribute("role")).toBe(role);
  });

  it("replaces a verified chain with the error when a new check fails", async () => {
    await mountPage();
    byTestId("verify-chain")!.click();
    await settle();

    vi.mocked(auditApi.verifyAuditChain).mockRejectedValueOnce(new Error(""));
    byTestId("verify-chain")!.click();
    await settle();

    expect(byTestId("chain-summary")).toBeNull();
    expect(
      document.body.querySelector("[role='alert']")?.textContent,
    ).toContain("Could not check the chain.");
  });

  it("shows why verifying failed", async () => {
    vi.mocked(auditApi.verifyAuditChain).mockRejectedValue(new Error(""));
    const host = await mountPage();

    byTestId("verify-chain")!.click();
    await settle();

    expect(host.textContent).toContain("Could not check the chain.");
  });

  it("shows a skeleton before the first page", async () => {
    vi.mocked(auditApi.listAuditEvents).mockReturnValue(new Promise(() => {}));
    await mountWithFeed();

    expect(byTestId("audit-skeleton")).not.toBeNull();
  });

  it("says when nothing matches", async () => {
    const host = await mountPage([]);

    expect(host.textContent).toContain("No audit events");
    expect(byTestId("audit-table")).toBeNull();
  });

  it("says when loading failed", async () => {
    vi.mocked(auditApi.listAuditEvents).mockRejectedValue(new Error("down"));
    const host = await mountWithFeed();

    expect(host.textContent).toContain("Could not load audit events.");
  });

  it("loads the events again from Refresh", async () => {
    await mountPage();

    buttonNamed("Refresh").click();
    await settle();

    expect(auditApi.listAuditEvents).toHaveBeenCalledTimes(2);
  });

  it("asks for the next page from Load more", async () => {
    vi.mocked(auditApi.listAuditEvents)
      .mockResolvedValueOnce({ items: [event], nextCursor: "cursor_2" })
      .mockResolvedValue({ items: [], nextCursor: null });
    await mountWithFeed();

    buttonWithText("Load more").click();
    await settle();

    expect(auditApi.listAuditEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: "cursor_2" }),
      expect.any(AbortSignal),
    );
  });

  it("clears the actor from its chip", async () => {
    route.query = { actor: "usr_maya" };
    await mountPage();

    buttonNamed("Clear Actor filter").click();

    expect(router.replace).toHaveBeenLastCalledWith({ query: {} });
  });

  it.each([
    {
      chip: "Action",
      item: "secret.created",
      query: { action: "secret.created" },
    },
    {
      chip: "Where",
      item: "payments/prod",
      query: { projectId: "prj_1", environmentId: "env_1" },
    },
  ])("filters by $chip from its chip", async ({ chip, item, query }) => {
    await mountPage();

    await pickFromChip(chip, item);

    expect(router.replace).toHaveBeenLastCalledWith({ query });
  });

  it("opens an event from its phone card", async () => {
    await mountPage();

    byTestId("audit-cards")!.querySelector("button")!.click();
    await settle();

    expect(byTestId("audit-event")?.textContent).toContain("Event #4812");
  });

  it("opens an event from the row with the Enter key", async () => {
    await mountPage();

    byTestId("audit-row")!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter" }),
    );
    await settle();

    expect(byTestId("audit-event")?.textContent).toContain("Event #4812");
  });

  it("names an event with no sequence number by its id, with no credential", async () => {
    signInAs(["audit.read"]);
    await mountPage([bare]);
    await openRow();

    const drawer = byTestId("audit-event")!;
    expect(drawer.textContent).toContain("Event aud_1");
    expect(drawer.textContent).not.toContain("Credential");
    expect(byTestId("audit-chain")).toBeNull();
  });

  it("shows a resource that isn't a secret with its type and id", async () => {
    await mountPage([{ ...bare, resourceType: "token", resourceId: "tok_1" }]);
    await openRow();

    const resource = Array.from(
      byTestId("audit-event")!.querySelectorAll("dl > div"),
    ).find((row) => row.querySelector("dt")?.textContent === "Resource");
    expect(resource?.querySelector("dd")?.textContent?.trim()).toMatch(
      /^token\s+tok_1$/,
    );
  });

  it("names a resource type without an id", async () => {
    await mountPage([{ ...bare, resourceType: "project", resourceId: null }]);
    await openRow();

    const resource = Array.from(
      byTestId("audit-event")!.querySelectorAll("dl > div"),
    ).find((row) => row.querySelector("dt")?.textContent === "Resource");
    expect(resource?.querySelector("dd")?.textContent?.trim()).toBe("project");
  });

  it("closes the drawer", async () => {
    await mountPage();
    await openRow();

    expect(byTestId("audit-row")!.classList.contains("bg-raised")).toBe(true);
    buttonNamed("Close").click();
    await settle();

    // The sheet's leave transition keeps its last content in jsdom, so the
    // row's selected highlight is what shows the event was let go.
    expect(byTestId("audit-row")!.classList.contains("bg-raised")).toBe(false);
  });
});
