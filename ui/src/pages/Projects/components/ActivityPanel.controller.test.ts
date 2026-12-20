import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";
import { useActivityPanelController } from "./ActivityPanel.controller";
import * as auditApi from "~/services/audit.api";
import type { AuditEvent } from "~/services/audit.api";
import type { Environment } from "~/services";
import { mountController } from "~/tests/mount-controller";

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

function event(overrides: Partial<AuditEvent>): AuditEvent {
  return {
    id: "aud_1",
    actorType: "admin",
    actorId: "usr_1",
    actorLabel: "maya@dopbase.com",
    action: "secret.revealed",
    projectId: "prj_pay",
    environmentId: "env_prod",
    resourceType: "secret",
    resourceId: "STRIPE_WEBHOOK_SECRET",
    ipAddress: null,
    metadata: {},
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

function panel() {
  return mountController(() =>
    useActivityPanelController(ref("prj_pay"), ref(prod), ref([prod])),
  ).controller;
}

beforeEach(() => {
  vi.mocked(auditApi.listAuditEvents).mockReset();
  vi.mocked(auditApi.listAuditEvents).mockResolvedValue({
    items: [event({})],
    nextCursor: null,
  });
});

describe("useActivityPanelController", () => {
  it("lists this environment's events first", async () => {
    const c = panel();

    await vi.waitFor(() => expect(c.rows.value).toHaveLength(1));
    expect(auditApi.listAuditEvents).toHaveBeenCalledWith(
      {
        limit: 25,
        projectId: "prj_pay",
        environmentId: "env_prod",
        action: undefined,
        actor: undefined,
      },
      expect.any(AbortSignal),
    );
    expect(c.rows.value[0]).toMatchObject({
      time: "just now",
      actor: "maya@dopbase.com",
      where: "prod",
      whereProtected: true,
      details: "STRIPE_WEBHOOK_SECRET",
    });
  });

  it("widens to the whole project and narrows by action and actor", async () => {
    const c = panel();
    await vi.waitFor(() => expect(c.rows.value).toHaveLength(1));

    c.wholeProject.value = true;
    c.action.value = "secret.updated";
    c.actor.value = " lead@dopbase.com ";
    await nextTick();

    await vi.waitFor(() =>
      expect(auditApi.listAuditEvents).toHaveBeenLastCalledWith(
        {
          limit: 25,
          projectId: "prj_pay",
          environmentId: undefined,
          action: "secret.updated",
          actor: "lead@dopbase.com",
        },
        expect.any(AbortSignal),
      ),
    );
  });

  it("links to the audit log with the same filters", () => {
    const c = panel();

    c.action.value = "secret.updated";
    c.actor.value = " lead@dopbase.com ";

    expect(c.auditLink.value).toEqual({
      name: "audit",
      query: {
        projectId: "prj_pay",
        environmentId: "env_prod",
        action: "secret.updated",
        actor: "lead@dopbase.com",
      },
    });
  });

  it("appends the next page", async () => {
    vi.mocked(auditApi.listAuditEvents)
      .mockResolvedValueOnce({ items: [event({})], nextCursor: "c2" })
      .mockResolvedValueOnce({
        items: [event({ id: "aud_2", environmentId: null })],
        nextCursor: null,
      });
    const c = panel();
    await vi.waitFor(() => expect(c.nextCursor.value).toBe("c2"));

    await c.loadMore();

    expect(c.rows.value.map((row) => row.where)).toEqual(["prod", null]);
    expect(c.nextCursor.value).toBeNull();
  });

  it("cancels the older request when a filter changes", async () => {
    vi.mocked(auditApi.listAuditEvents).mockReturnValueOnce(
      new Promise(() => {}),
    );
    const c = panel();
    await nextTick();
    const first = vi.mocked(auditApi.listAuditEvents).mock.calls[0]![1]!;

    c.wholeProject.value = true;
    await nextTick();

    expect(first.aborted).toBe(true);
    await vi.waitFor(() => expect(c.rows.value).toHaveLength(1));
  });

  it("keeps Load more on the feed shown when a filter changes meanwhile", async () => {
    let answerOldPage!: (page: auditApi.AuditPage) => void;
    vi.mocked(auditApi.listAuditEvents)
      .mockResolvedValueOnce({ items: [event({})], nextCursor: "c2" })
      .mockImplementationOnce(
        () => new Promise((resolve) => (answerOldPage = resolve)),
      )
      .mockResolvedValueOnce({
        items: [event({ id: "aud_wide", environmentId: null })],
        nextCursor: null,
      });
    const c = panel();
    await vi.waitFor(() => expect(c.rows.value).toHaveLength(1));

    const more = c.loadMore();
    c.wholeProject.value = true;
    await vi.waitFor(() =>
      expect(c.rows.value.map((row) => row.event.id)).toEqual(["aud_wide"]),
    );
    answerOldPage({
      items: [event({ id: "aud_old_page" })],
      nextCursor: null,
    });
    await more;

    expect(c.rows.value.map((row) => row.event.id)).toEqual(["aud_wide"]);
    expect(c.loadError.value).toBeNull();
  });

  it("explains a failed load", async () => {
    vi.mocked(auditApi.listAuditEvents).mockRejectedValue(new Error(""));
    const c = panel();

    await vi.waitFor(() =>
      expect(c.loadError.value).toBe("Could not load the activity."),
    );
  });
  it("tries again with load", async () => {
    const c = panel();
    await vi.waitFor(() => expect(c.rows.value).toHaveLength(1));

    await c.load();

    expect(auditApi.listAuditEvents).toHaveBeenCalledTimes(2);
  });

  it("sends no request without a project, not even on load", async () => {
    const none = mountController(() =>
      useActivityPanelController(ref(null), ref(null), ref([])),
    ).controller;

    await none.load();

    expect(auditApi.listAuditEvents).not.toHaveBeenCalled();
  });

  it("links to the whole audit log without a project", () => {
    const none = mountController(() =>
      useActivityPanelController(ref(null), ref(null), ref([])),
    ).controller;

    expect(none.auditLink.value).toEqual({ name: "audit", query: {} });
  });

  it("keeps the rows shown when Load more fails", async () => {
    vi.mocked(auditApi.listAuditEvents)
      .mockResolvedValueOnce({ items: [event({})], nextCursor: "c2" })
      .mockRejectedValueOnce(new Error("boom"));
    const c = panel();
    await vi.waitFor(() => expect(c.nextCursor.value).toBe("c2"));

    await c.loadMore();

    expect(c.loadError.value).toBe("boom");
    expect(c.rows.value).toHaveLength(1);
  });

  async function describedAs(overrides: Partial<AuditEvent>) {
    vi.mocked(auditApi.listAuditEvents).mockResolvedValue({
      items: [event(overrides)],
      nextCursor: null,
    });
    const c = panel();
    await vi.waitFor(() => expect(c.rows.value).toHaveLength(1));
    return c.rows.value[0]!;
  }

  it("describes an event by its metadata first", async () => {
    const row = await describedAs({ metadata: { email: "lead@dopbase.com" } });

    expect(row.details).toBe("lead@dopbase.com");
  });

  it("describes an event by its resource when the metadata says nothing", async () => {
    const row = await describedAs({ metadata: { email: "" } });

    expect(row.details).toBe("STRIPE_WEBHOOK_SECRET");
  });

  it("leaves the details empty with neither metadata nor a resource", async () => {
    const row = await describedAs({ metadata: {}, resourceId: null });

    expect(row.details).toBe("");
  });

  it("names the actor by its type when it has no label", async () => {
    const row = await describedAs({ actorLabel: null, actorType: "runner" });

    expect(row.actor).toBe("runner");
  });
});
