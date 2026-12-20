import { beforeEach, describe, expect, it, vi } from "vitest";
import { freshPinia } from "~/tests/pinia";
import { shortHash, useAuditController } from "./Audit.controller";
import * as auditApi from "~/services/audit.api";
import * as projectsApi from "~/services/projects.api";
import * as environmentsApi from "~/services/environments.api";
import * as usersApi from "~/services/users.api";
import * as agentsApi from "~/services/agents.api";
import { ApiError } from "~/services/http.client";
import { mountController } from "~/tests/mount-controller";
import { maya, reviewBot, settle, signInAs } from "~/tests/people";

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

const event: auditApi.AuditEvent = {
  id: "aud_1",
  actorType: "admin",
  actorId: "usr_1",
  actorLabel: "a@b.c",
  action: "secret.revealed",
  projectId: "prj_1",
  environmentId: "env_1",
  resourceType: "secret",
  resourceId: "DATABASE_URL",
  ipAddress: null,
  metadata: {},
  createdAt: "2026-08-28T00:00:00Z",
  seq: 4812,
  recordHash: "9f2c0000000000000000a71e",
};

const report: auditApi.ChainVerifyReport = {
  ok: true,
  records: 4812,
  headSeq: 4812,
  headHash: "9f2c0000000000000000a71e",
  legacy: 0,
  unsequenced: 0,
  prunedSeq: null,
  broken: null,
};

/** Runs the controller mounted, so its first load and options run too. */
async function mounted() {
  const { controller } = mountController(useAuditController);
  await settle();
  return controller;
}

beforeEach(() => {
  freshPinia();
  vi.clearAllMocks();
  route.query = {};
  signInAs(["audit.read"]);
  vi.mocked(auditApi.listAuditEvents).mockResolvedValue({
    items: [event],
    nextCursor: null,
  });
  vi.mocked(auditApi.verifyAuditChain).mockResolvedValue(report);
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
  vi.mocked(usersApi.fetchUserIdentities).mockResolvedValue([
    { id: maya.id, email: maya.email },
  ]);
  vi.mocked(agentsApi.fetchAgents).mockResolvedValue([reviewBot]);
});

describe("useAuditController", () => {
  it("describes the audit scope the viewer's capabilities allow", () => {
    signInAs([]);
    expect(
      mountController(useAuditController).controller.scopeDescription.value,
    ).toBe("Your own actions on this server. Values never appear here.");

    signInAs(["audit.read"]);
    expect(
      mountController(useAuditController).controller.scopeDescription.value,
    ).toBe(
      "Events on this server's settings and on the projects you reach. Values never appear here.",
    );

    signInAs(["audit.read_all"]);
    expect(
      mountController(useAuditController).controller.scopeDescription.value,
    ).toBe("Every event on this server. Values never appear here.");
  });

  it("loads the first page with a page-size limit and no empty filters", async () => {
    vi.mocked(auditApi.listAuditEvents).mockResolvedValueOnce({
      items: [event],
      nextCursor: "cursor_2",
    });
    const c = await mounted();

    expect(auditApi.listAuditEvents).toHaveBeenCalledWith(
      {
        limit: 25,
        action: undefined,
        projectId: undefined,
        environmentId: undefined,
        actor: undefined,
      },
      expect.any(AbortSignal),
    );
    expect(c.items.value).toEqual([event]);
    expect(c.nextCursor.value).toBe("cursor_2");
    expect(c.hasLoaded.value).toBe(true);
  });

  it("puts a chosen action in the address and reloads with it", async () => {
    const c = await mounted();

    c.setAction("secret.revealed");
    await settle();

    expect(router.replace).toHaveBeenLastCalledWith({
      query: { action: "secret.revealed" },
    });
    expect(auditApi.listAuditEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: "secret.revealed" }),
      expect.any(AbortSignal),
    );
  });

  it("filters by an environment along with its project", async () => {
    const c = await mounted();

    c.setWhere("environment:env_1");
    await settle();
    expect(c.whereValue.value).toBe("environment:env_1");
    expect(auditApi.listAuditEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ projectId: "prj_1", environmentId: "env_1" }),
      expect.any(AbortSignal),
    );
    expect(router.replace).toHaveBeenLastCalledWith({
      query: { projectId: "prj_1", environmentId: "env_1" },
    });
  });

  it("drops the environment when a whole project is picked", async () => {
    const c = await mounted();

    c.setWhere("environment:env_1");
    c.setWhere("project:prj_1");
    expect(c.filters).toMatchObject({ projectId: "prj_1", environmentId: "" });
  });

  it("clears Where from the filters and the address", async () => {
    const c = await mounted();

    c.setWhere("environment:env_1");
    c.setWhere(null);
    await settle();
    expect(router.replace).toHaveBeenLastCalledWith({ query: {} });
    expect(c.whereValue.value).toBeNull();
  });

  it("offers each project followed by its environments under Where", async () => {
    const c = await mounted();

    expect(c.whereOptions.value).toEqual([
      { value: "project:prj_1", label: "payments" },
      { value: "environment:env_1", label: "payments/prod" },
    ]);
  });

  it("preselects the Actor chip from ?actor= with the agent's name", async () => {
    signInAs(["audit.read", "agents.view_all"]);
    route.query = { actor: "usr_bot" };
    const c = await mounted();

    expect(auditApi.listAuditEvents).toHaveBeenCalledWith(
      expect.objectContaining({ actor: "usr_bot" }),
      expect.any(AbortSignal),
    );
    expect(c.actorOptions.value).toContainEqual({
      value: "usr_bot",
      label: "review-bot",
    });
  });

  it("keeps an unknown ?actor= as a chip when people can't be listed", async () => {
    route.query = { actor: "usr_gone" };
    const c = await mounted();

    expect(usersApi.fetchUserIdentities).not.toHaveBeenCalled();
    expect(c.actorOptions.value).toEqual([
      { value: "usr_1", label: "a@b.c" },
      { value: "usr_gone", label: "usr_gone" },
    ]);
  });

  it("starts from a project page's Activity link", async () => {
    route.query = { projectId: "prj_1", environmentId: "env_1" };
    const c = await mounted();

    expect(c.whereValue.value).toBe("environment:env_1");
    expect(c.where(event)).toBe("payments/prod");
  });

  it("appends cursor pages on loadMore", async () => {
    vi.mocked(auditApi.listAuditEvents)
      .mockResolvedValueOnce({ items: [event], nextCursor: "cursor_2" })
      .mockResolvedValueOnce({
        items: [{ ...event, id: "aud_2" }],
        nextCursor: null,
      });
    const c = await mounted();
    await c.loadMore();

    expect(auditApi.listAuditEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: "cursor_2" }),
      expect.any(AbortSignal),
    );
    expect(c.items.value.map((item) => item.id)).toEqual(["aud_1", "aud_2"]);
    expect(c.nextCursor.value).toBeNull();
  });

  it("surfaces loading failures", async () => {
    vi.mocked(auditApi.listAuditEvents).mockRejectedValueOnce(
      new Error("down"),
    );
    const c = await mounted();

    expect(c.loadError.value).toBe("Could not load audit events.");
    expect(c.hasLoaded.value).toBe(false);
  });

  it("ignores a late failure from the page an older filter asked for", async () => {
    let failFirst!: (cause: Error) => void;
    vi.mocked(auditApi.listAuditEvents)
      .mockReturnValueOnce(new Promise((_, reject) => (failFirst = reject)))
      .mockResolvedValueOnce({
        items: [{ ...event, id: "aud_2" }],
        nextCursor: null,
      });
    const c = await mounted();

    c.setAction("secret.revealed");
    await settle();
    failFirst(new Error("stale"));
    await settle();

    expect(c.loadError.value).toBeNull();
    expect(c.items.value.map((item) => item.id)).toEqual(["aud_2"]);
  });

  it("names the credential when a token made the request", async () => {
    const c = await mounted();

    expect(c.credential({ ...event, actorType: "personal_token" })).toBe(
      "personal token",
    );
    expect(c.credential({ ...event, actorType: "runner" })).toBe(
      "runner token",
    );
    expect(c.credential(event)).toBeNull();
  });

  it("opens an event in the drawer", async () => {
    const c = await mounted();

    c.openEvent(event);
    expect(c.selected.value).toEqual(event);
  });

  it("says it's checking the chain while the check runs", async () => {
    signInAs(["audit.read_all", "audit.verify"]);
    const c = await mounted();

    c.openEvent(event);
    expect(c.chainLine(event)).toEqual({
      tone: "neutral",
      text: "Checking the chain…",
    });
  });

  it("says the chain is verified up to its head once the check ends", async () => {
    signInAs(["audit.read_all", "audit.verify"]);
    const c = await mounted();

    c.openEvent(event);
    await settle();
    expect(c.chainLine(event)).toEqual({
      tone: "ok",
      text: "Chain verified up to #4812 · sha256 9f2c…a71e",
    });
  });

  it("checks the chain once per visit", async () => {
    signInAs(["audit.read_all", "audit.verify"]);
    const c = await mounted();

    c.openEvent(event);
    await settle();
    c.closeEvent();
    c.openEvent({ ...event, id: "aud_2" });
    await settle();
    expect(auditApi.verifyAuditChain).toHaveBeenCalledTimes(1);
  });

  describe("with a chain broken at #4001", () => {
    beforeEach(() => {
      signInAs(["audit.verify"]);
      vi.mocked(auditApi.verifyAuditChain).mockResolvedValue({
        ...report,
        ok: false,
        records: 4000,
        broken: { seq: 4001, id: "aud_x", reason: "record hash mismatch" },
      });
    });

    it("says where the chain breaks for an event after the break", async () => {
      const c = await mounted();
      await c.verifyChain();

      expect(c.chainLine(event)).toEqual({
        tone: "crit",
        text: "Chain broken at #4001: record hash mismatch",
      });
    });

    it("vouches for an event before the break up to the record before it", async () => {
      const c = await mounted();
      await c.verifyChain();

      expect(c.chainLine({ ...event, seq: 12, recordHash: null })).toEqual({
        tone: "ok",
        text: "Chain verified up to #4000",
      });
    });

    it("sums up the whole log as broken at that record", async () => {
      const c = await mounted();
      await c.verifyChain();

      expect(c.chainSummary.value).toEqual({
        tone: "crit",
        text: "The chain breaks at #4001: record hash mismatch",
      });
    });
  });

  it("says the chain can't vouch for events from before it", async () => {
    signInAs(["audit.verify"]);
    const c = await mounted();
    await c.verifyChain();

    expect(c.chainLine({ ...event, seq: null })).toEqual({
      tone: "neutral",
      text: "This event is older than the hash chain, so the chain can't vouch for it.",
    });
  });

  it("sums up a verified chain with its head and record count", async () => {
    signInAs(["audit.verify"]);
    const c = await mounted();
    await c.verifyChain();

    expect(c.chainSummary.value).toEqual({
      tone: "ok",
      text: "Chain verified up to #4812. 4812 records checked.",
    });
  });

  it("doesn't vouch for an event newer than the last check", async () => {
    signInAs(["audit.verify"]);
    const c = await mounted();
    await c.verifyChain();

    expect(c.chainLine({ ...event, seq: 4900 })).toEqual({
      tone: "neutral",
      text: "This event came after the last chain check. Verify the chain again to cover it.",
    });
  });

  it("doesn't vouch for a sequenced event when the check had no head", async () => {
    signInAs(["audit.verify"]);
    vi.mocked(auditApi.verifyAuditChain).mockResolvedValue({
      ...report,
      records: 0,
      headSeq: null,
      headHash: null,
    });
    const c = await mounted();
    await c.verifyChain();

    expect(c.chainLine(event)?.tone).toBe("neutral");
  });

  it("leaves the chain alone for roles without audit.verify", async () => {
    const c = await mounted();

    c.openEvent(event);
    await c.verifyChain();

    expect(auditApi.verifyAuditChain).not.toHaveBeenCalled();
    expect(c.chainLine(event)).toBeNull();
  });

  it("shows why the chain check failed", async () => {
    signInAs(["audit.verify"]);
    vi.mocked(auditApi.verifyAuditChain).mockRejectedValue(
      new ApiError(403, { AUTHORIZATION_DENIED: "Not for this token." }),
    );
    const c = await mounted();
    await c.verifyChain();

    expect(c.verifyError.value).toBe("Not for this token.");
    expect(c.chainLine(event)).toEqual({
      tone: "crit",
      text: "Not for this token.",
    });
  });

  it("puts the event's fields in the code block, without empty ones", async () => {
    const c = await mounted();

    expect(
      JSON.parse(
        c.eventPayload({
          ...event,
          environmentId: null,
          metadata: { count: 3 },
        }),
      ),
    ).toEqual({
      id: "aud_1",
      action: "secret.revealed",
      actorType: "admin",
      actor: "usr_1",
      project: "prj_1",
      resourceType: "secret",
      resource: "DATABASE_URL",
      metadata: { count: 3 },
      createdAt: "2026-08-28T00:00:00Z",
    });
  });

  it("shortens hashes to their ends", () => {
    expect(shortHash("abcdef0123456789")).toBe("abcd…6789");
    expect(shortHash("abc")).toBe("abc");
  });

  describe("more filters and lines", () => {
    it("puts a chosen actor in the address and clears it", async () => {
      const c = await mounted();

      c.setActor("usr_1");
      expect(router.replace).toHaveBeenLastCalledWith({
        query: { actor: "usr_1" },
      });
      c.setActor(null);
      c.setAction(null);
      expect(router.replace).toHaveBeenLastCalledWith({ query: {} });
    });

    it("lists people and agents for viewers who can see them", async () => {
      signInAs(["audit.read", "users.view", "agents.view"]);
      const c = await mounted();
      await c.loadFilterOptions();

      expect(c.actorOptions.value).toEqual(
        expect.arrayContaining([
          { value: maya.id, label: maya.email },
          { value: reviewBot.id, label: reviewBot.name },
        ]),
      );
    });

    it("offers an unknown action from the address or the events", async () => {
      route.query = { action: "custom.thing" };
      vi.mocked(auditApi.listAuditEvents).mockResolvedValue({
        items: [event, { ...event, id: "aud_2", action: "other.thing" }],
        nextCursor: null,
      });
      const c = await mounted();

      const values = c.actionOptions.value.map((option) => option.value);
      expect(values.slice(-2)).toEqual(["custom.thing", "other.thing"]);
    });

    it("keeps an unknown project from the address under Where", async () => {
      route.query = { projectId: "prj_gone" };
      const c = await mounted();
      expect(c.whereOptions.value.at(-1)).toEqual({
        value: "project:prj_gone",
        label: "prj_gone",
      });
    });

    it("keeps an unknown environment from the address under Where", async () => {
      route.query = { environmentId: "env_gone" };
      const c = await mounted();
      expect(c.whereOptions.value.at(-1)).toEqual({
        value: "environment:env_gone",
        label: "env_gone",
      });
    });

    it("filters by no project for an environment it can't place", async () => {
      const c = await mounted();
      c.setWhere("environment:env_gone");
      expect(c.filters).toMatchObject({
        projectId: "",
        environmentId: "env_gone",
      });
    });

    it("names only the project for an event with no environment", async () => {
      const c = await mounted();
      expect(c.where({ ...event, environmentId: null })).toBe("payments");
    });

    it("names no place for an event with no project or environment", async () => {
      const c = await mounted();
      expect(c.where({ ...event, environmentId: null, projectId: null })).toBe(
        "",
      );
    });

    it("shows the id of a project that is gone", async () => {
      const c = await mounted();
      expect(c.projectName("prj_gone")).toBe("prj_gone");
    });

    it("names no project without an id", async () => {
      const c = await mounted();
      expect(c.projectName(null)).toBe("");
    });

    it("names no environment without an id", async () => {
      const c = await mounted();
      expect(c.environmentName(null)).toBe("");
    });

    it("names the actor by id when it has no label", async () => {
      const c = await mounted();
      expect(c.actorName({ ...event, actorLabel: null })).toBe("usr_1");
    });

    it("names the actor by type when it has no label or id", async () => {
      const c = await mounted();
      expect(c.actorName({ ...event, actorLabel: null, actorId: null })).toBe(
        "admin",
      );
    });

    it("asks for the first page again on load", async () => {
      const c = await mounted();

      await c.load();

      expect(auditApi.listAuditEvents).toHaveBeenCalledTimes(2);
      expect(auditApi.listAuditEvents).toHaveBeenLastCalledWith(
        expect.not.objectContaining({ cursor: expect.anything() }),
        expect.any(AbortSignal),
      );
    });

    it("says when loading more fails", async () => {
      vi.mocked(auditApi.listAuditEvents)
        .mockResolvedValueOnce({ items: [event], nextCursor: "cursor_2" })
        .mockRejectedValueOnce(new Error("down"));
      const c = await mounted();
      await c.loadMore();

      expect(c.loadError.value).toBe("Could not load more audit events.");
      expect(c.loadingMore.value).toBe(false);
      expect(c.items.value).toHaveLength(1);
    });

    it("clears the load-more message when the list loads again", async () => {
      vi.mocked(auditApi.listAuditEvents)
        .mockResolvedValueOnce({ items: [event], nextCursor: "cursor_2" })
        .mockRejectedValueOnce(new Error("down"));
      const c = await mounted();
      await c.loadMore();

      vi.mocked(auditApi.listAuditEvents).mockResolvedValue({
        items: [event],
        nextCursor: null,
      });
      await c.load();
      expect(c.loadError.value).toBeNull();
    });

    it.each([
      [1, "1 record was written outside the chain."],
      [3, "3 records were written outside the chain."],
    ])(
      "sums up a chain with %i records written outside it",
      async (unsequenced, text) => {
        signInAs(["audit.verify"]);
        vi.mocked(auditApi.verifyAuditChain).mockResolvedValue({
          ...report,
          ok: false,
          unsequenced,
        });
        const c = await mounted();
        await c.verifyChain();

        expect(c.chainSummary.value?.text).toBe(text);
      },
    );

    it("says the check failed on an event when records were written outside the chain", async () => {
      signInAs(["audit.verify"]);
      vi.mocked(auditApi.verifyAuditChain).mockResolvedValue({
        ...report,
        ok: false,
        unsequenced: 1,
      });
      const c = await mounted();
      await c.verifyChain();

      expect(c.chainLine(event)).toEqual({
        tone: "crit",
        text: "The chain check failed. Records were written outside it.",
      });
    });

    it("says nothing about the chain before a check", async () => {
      signInAs(["audit.verify"]);
      const c = await mounted();

      expect(c.chainSummary.value).toBeNull();
      expect(c.chainLine(event)).toBeNull();
    });

    it("sums up a one-record chain with no head", async () => {
      signInAs(["audit.verify"]);
      vi.mocked(auditApi.verifyAuditChain).mockResolvedValue({
        ...report,
        records: 1,
        headSeq: null,
      });
      const c = await mounted();
      await c.verifyChain();

      expect(c.chainSummary.value?.text).toBe(
        "Chain verified. 1 record checked.",
      );
    });

    it("checks the chain once while a check runs", async () => {
      signInAs(["audit.verify"]);
      const c = await mounted();

      const first = c.verifyChain();
      await c.verifyChain();
      await first;
      c.openEvent(event);

      expect(auditApi.verifyAuditChain).toHaveBeenCalledTimes(1);
    });

    it("leaves out every empty field in the code block", async () => {
      const c = await mounted();

      expect(
        JSON.parse(
          c.eventPayload({
            ...event,
            projectId: null,
            environmentId: "env_1",
            resourceType: null,
            resourceId: null,
          }),
        ),
      ).toEqual({
        id: "aud_1",
        action: "secret.revealed",
        actorType: "admin",
        actor: "usr_1",
        environment: "env_1",
        createdAt: "2026-08-28T00:00:00Z",
      });
    });
  });
});

describe("useAuditController while lists load or fail", () => {
  it("shows an empty feed while the first page loads", () => {
    vi.mocked(auditApi.listAuditEvents).mockReturnValueOnce(
      new Promise(() => {}),
    );
    const { controller } = mountController(useAuditController);

    expect(controller.loading.value).toBe(true);
    expect(controller.items.value).toEqual([]);
  });

  it("offers only the projects under Where when environments fail to load", async () => {
    vi.mocked(environmentsApi.listEnvironments).mockRejectedValue(
      new Error("down"),
    );
    const c = await mounted();
    expect(c.whereOptions.value).toEqual([
      { value: "project:prj_1", label: "payments" },
    ]);
  });

  it("offers nothing under Where when projects fail to load", async () => {
    vi.mocked(projectsApi.listProjects).mockRejectedValue(new Error("down"));
    const c = await mounted();
    expect(c.whereOptions.value).toEqual([]);
  });

  it("offers no next page for the rows left from the last filters", async () => {
    vi.mocked(auditApi.listAuditEvents)
      .mockResolvedValueOnce({ items: [event], nextCursor: "cursor_2" })
      .mockReturnValueOnce(new Promise(() => {}));
    const c = await mounted();
    expect(c.nextCursor.value).toBe("cursor_2");

    c.setAction("secret.revealed");
    await settle();

    expect(c.items.value).toEqual([event]);
    expect(c.nextCursor.value).toBeNull();
  });

  it("leaves an event with no actor id out of the actor options", async () => {
    vi.mocked(auditApi.listAuditEvents).mockResolvedValueOnce({
      items: [event, { ...event, id: "aud_2", actorId: null }],
      nextCursor: null,
    });
    const c = await mounted();

    expect(c.actorOptions.value).toEqual([{ value: "usr_1", label: "a@b.c" }]);
  });

  it("puts each environment under its own project only", async () => {
    vi.mocked(projectsApi.listProjects).mockResolvedValue([
      { id: "prj_1", name: "payments", createdAt: "", updatedAt: "" },
      { id: "prj_2", name: "search", createdAt: "", updatedAt: "" },
    ]);
    const c = await mounted();

    expect(c.whereOptions.value.map((option) => option.label)).toEqual([
      "payments",
      "payments/prod",
      "search",
    ]);
  });

  it("drops a load-more failure once the filters changed", async () => {
    let failMore!: (cause: Error) => void;
    vi.mocked(auditApi.listAuditEvents)
      .mockResolvedValueOnce({ items: [event], nextCursor: "cursor_2" })
      .mockReturnValueOnce(new Promise((_, reject) => (failMore = reject)))
      .mockResolvedValue({ items: [event], nextCursor: null });
    const c = await mounted();
    const more = c.loadMore();

    c.setAction("secret.revealed");
    await settle();
    failMore(new Error("down"));
    await more;

    expect(c.loadError.value).toBeNull();
  });
});
