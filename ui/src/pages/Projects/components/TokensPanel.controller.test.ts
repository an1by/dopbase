import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";
import {
  describeExpiry,
  useTokensPanelController,
} from "./TokensPanel.controller";
import * as tokensApi from "~/services/tokens.api";
import { ApiError } from "~/services/http.client";
import { mountController } from "~/tests/mount-controller";
import { settle } from "~/tests/people";
import { cacheContents } from "~/tests/pinia";
import { useRunDialogController } from "./RunDialog.controller";
import type { Environment } from "~/services";

vi.mock("~/services/tokens.api");

const token = {
  id: "tok_1",
  environmentId: "env_1",
  name: "deploy",
  createdAt: "2026-08-28T00:00:00Z",
  expiresAt: null,
  lastUsedAt: null,
  revokedAt: null,
};

const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");

afterEach(() => {
  vi.useRealTimers();
  if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
  else Reflect.deleteProperty(navigator, "clipboard");
});

function makeController() {
  return mountController(() => useTokensPanelController(ref("env_1")))
    .controller;
}

describe("useTokensPanelController", () => {
  it("ignores an older environment response that resolves last", async () => {
    let resolveFirst!: (value: (typeof token)[]) => void;
    let resolveSecond!: (value: (typeof token)[]) => void;
    vi.mocked(tokensApi.listTokens)
      .mockReturnValueOnce(new Promise((resolve) => (resolveFirst = resolve)))
      .mockReturnValueOnce(new Promise((resolve) => (resolveSecond = resolve)));
    const environmentId = ref("env_1");
    const c = mountController(() =>
      useTokensPanelController(environmentId),
    ).controller;
    environmentId.value = "env_2";
    await nextTick();
    const current = { ...token, id: "tok_current", environmentId: "env_2" };
    resolveSecond([current]);
    await vi.waitFor(() => expect(c.tokens.value).toEqual([current]));
    resolveFirst([{ ...token, id: "tok_stale" }]);
    await settle();
    expect(c.tokens.value).toEqual([current]);
    expect(c.loading.value).toBe(false);
  });

  it("creates a token and exposes the plaintext exactly once", async () => {
    vi.mocked(tokensApi.listTokens).mockResolvedValue([]);
    vi.mocked(tokensApi.createToken).mockResolvedValueOnce({
      token,
      plaintextToken: "dbs_secret",
    });
    const c = makeController();
    await c.create("deploy");
    expect(tokensApi.createToken).toHaveBeenCalledWith("env_1", {
      name: "deploy",
      role: "runner",
      expiresIn: "90d",
    });
    expect(c.created.value?.plaintextToken).toBe("dbs_secret");
    expect(cacheContents()).not.toContain("dbs_secret");
    c.acknowledgeCreated();
    expect(c.created.value).toBeNull();
  });

  it("still shows the plaintext when the environment changes mid-create", async () => {
    vi.mocked(tokensApi.listTokens).mockResolvedValue([]);
    let finish!: (value: {
      token: typeof token;
      plaintextToken: string;
    }) => void;
    vi.mocked(tokensApi.createToken).mockReturnValueOnce(
      new Promise((resolve) => (finish = resolve)),
    );
    const environmentId = ref("env_1");
    const c = mountController(() =>
      useTokensPanelController(environmentId),
    ).controller;
    const pending = c.create("deploy");
    environmentId.value = "env_2";
    await nextTick();

    finish({ token, plaintextToken: "dbs_secret" });
    await pending;

    // The token exists either way; this is the only chance to copy it.
    expect(c.created.value?.plaintextToken).toBe("dbs_secret");
    expect(c.creating.value).toBe(false);
  });

  it("discards the plaintext when the panel unmounts", async () => {
    vi.mocked(tokensApi.listTokens).mockResolvedValue([]);
    vi.mocked(tokensApi.createToken).mockResolvedValueOnce({
      token,
      plaintextToken: "dbs_secret",
    });
    const { controller, unmount } = mountController(() =>
      useTokensPanelController(ref("env_1")),
    );
    await controller.create("deploy");
    expect(controller.created.value?.plaintextToken).toBe("dbs_secret");

    unmount();

    expect(controller.created.value).toBeNull();
  });

  it("maps name conflicts to a friendly message", async () => {
    vi.mocked(tokensApi.listTokens).mockResolvedValue([]);
    const conflict = new ApiError(409, { TOKEN_NAME_TAKEN: "taken" });
    vi.mocked(tokensApi.createToken).mockRejectedValueOnce(conflict);
    const c = makeController();
    await expect(c.create("deploy")).rejects.toBe(conflict);
    expect(c.actionError.value).toBe(
      "A live token already has this name. Revoke it or pick another name.",
    );
  });

  it("passes a selected custom expiry to the API", async () => {
    vi.mocked(tokensApi.listTokens).mockResolvedValue([]);
    vi.mocked(tokensApi.createToken).mockResolvedValueOnce({
      token,
      plaintextToken: "dbs_secret",
    });
    const c = makeController();
    await c.create("deploy", "12h");
    expect(tokensApi.createToken).toHaveBeenCalledWith("env_1", {
      name: "deploy",
      role: "runner",
      expiresIn: "12h",
    });
  });

  it("leaves an empty name out so the server picks one", async () => {
    vi.mocked(tokensApi.listTokens).mockResolvedValue([]);
    vi.mocked(tokensApi.createToken).mockResolvedValueOnce({
      token,
      plaintextToken: "dbs_secret",
    });
    const c = makeController();
    await c.create("", "12h");
    expect(
      vi.mocked(tokensApi.createToken).mock.calls.at(-1)?.[1].name,
    ).toBeUndefined();
  });

  it("revokes and reloads", async () => {
    vi.mocked(tokensApi.listTokens).mockResolvedValue([token]);
    vi.mocked(tokensApi.revokeToken).mockResolvedValueOnce({
      ...token,
      revokedAt: "2026-08-28T01:00:00Z",
    });
    const c = makeController();
    await vi.waitFor(() => expect(c.tokens.value).toEqual([token]));
    vi.mocked(tokensApi.listTokens).mockResolvedValue([]);

    await c.revoke(token);

    expect(tokensApi.revokeToken).toHaveBeenCalledWith("tok_1");
    expect(c.tokens.value).toEqual([]);
  });

  it("reloads the list after a create", async () => {
    vi.mocked(tokensApi.listTokens).mockResolvedValue([]);
    vi.mocked(tokensApi.createToken).mockResolvedValueOnce({
      token,
      plaintextToken: "dbs_secret",
    });
    const c = makeController();
    await vi.waitFor(() => expect(c.tokens.value).toEqual([]));
    vi.mocked(tokensApi.listTokens).mockResolvedValue([token]);

    await c.create("deploy");

    expect(c.tokens.value).toEqual([token]);
  });

  it("still refreshes after a revoke once the Run dialog that shared its list closed", async () => {
    vi.mocked(tokensApi.listTokens).mockResolvedValue([token]);
    vi.mocked(tokensApi.revokeToken).mockResolvedValueOnce({
      ...token,
      revokedAt: "2026-08-28T01:00:00Z",
    });
    const c = makeController();
    const open = ref(true);
    const environment = ref({ id: "env_1", name: "prod" } as Environment);
    mountController(() =>
      useRunDialogController(ref("payments"), environment, ref(true), open),
    );
    await vi.waitFor(() => expect(c.tokens.value).toEqual([token]));
    open.value = false;
    await nextTick();
    vi.mocked(tokensApi.listTokens).mockResolvedValue([]);

    await c.revoke(token);

    expect(c.tokens.value).toEqual([]);
  });
});

describe("describeExpiry", () => {
  const now = new Date("2026-10-01T00:00:00Z").getTime();

  it.each([
    [{ revokedAt: "2026-09-30T00:00:00Z" }, "Revoked", "crit", false],
    [{ expiresAt: null }, "Never", "default", true],
    [{ expiresAt: "2026-09-30T00:00:00Z" }, "Expired", "crit", false],
    [{ expiresAt: "2026-10-01T12:00:00Z" }, "Expires in 1 day", "warn", true],
    [{ expiresAt: "2026-10-04T00:00:00Z" }, "Expires in 3 days", "warn", true],
  ] as const)("%j reads %s", (overrides, expires, tone, active) => {
    expect(describeExpiry({ ...token, ...overrides }, now)).toEqual({
      expires,
      expiresTone: tone,
      active,
    });
  });

  it("shows the date when expiry is more than a week away", () => {
    const result = describeExpiry(
      { ...token, expiresAt: "2027-01-25T00:00:00Z" },
      now,
    );
    expect(result.expiresTone).toBe("default");
    expect(result.expires).toMatch(/2027/);
  });
});

describe("useTokensPanelController rows", () => {
  it("filters by name, ignoring case", async () => {
    vi.mocked(tokensApi.listTokens).mockResolvedValue([
      { ...token, id: "tok_1", name: "deploy-prod" },
      { ...token, id: "tok_2", name: "CI-staging" },
    ]);
    const c = makeController();
    await vi.waitFor(() => expect(c.rows.value).toHaveLength(2));

    c.filter.value = "ci";

    expect(c.rows.value?.map((row) => row.token.name)).toEqual(["CI-staging"]);
  });

  it("says when each token was last used", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-28T10:00:00Z"));
    vi.mocked(tokensApi.listTokens).mockResolvedValue([
      { ...token, id: "tok_1" },
      { ...token, id: "tok_2", lastUsedAt: "2026-11-28T07:00:00Z" },
    ]);
    const c = makeController();
    await vi.waitFor(() => expect(c.rows.value).toHaveLength(2));

    expect(c.rows.value?.map((row) => row.lastUsed)).toEqual([
      "Never",
      "3h ago",
    ]);
  });

  it("copies a token's name", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    vi.mocked(tokensApi.listTokens).mockResolvedValue([token]);
    const c = makeController();

    await c.copyName(token);

    expect(writeText).toHaveBeenCalledWith("deploy");
    expect(c.copiedId.value).toBe("tok_1");
  });
});

describe("useTokensPanelController failures", () => {
  it("names a generic create failure", async () => {
    vi.mocked(tokensApi.listTokens).mockResolvedValue([]);
    vi.mocked(tokensApi.createToken).mockRejectedValueOnce(new Error("down"));
    const c = makeController();

    await expect(c.create("deploy")).rejects.toThrow("down");

    expect(c.actionError.value).toBe("Could not create the token.");
  });

  it("rethrows an aborted sign-in without an error", async () => {
    vi.mocked(tokensApi.listTokens).mockResolvedValue([]);
    vi.mocked(tokensApi.createToken).mockRejectedValueOnce(
      new DOMException("closed", "AbortError"),
    );
    const c = makeController();

    await expect(c.create("deploy")).rejects.toThrow("closed");

    expect(c.actionError.value).toBeNull();
    expect(c.creating.value).toBe(false);
  });

  it("drops errors from an environment that's no longer shown", async () => {
    vi.mocked(tokensApi.listTokens).mockResolvedValue([]);
    let failCreate!: (cause: Error) => void;
    let failRevoke!: (cause: Error) => void;
    vi.mocked(tokensApi.createToken).mockReturnValueOnce(
      new Promise((_, reject) => (failCreate = reject)),
    );
    vi.mocked(tokensApi.revokeToken).mockReturnValueOnce(
      new Promise((_, reject) => (failRevoke = reject)),
    );
    const environmentId = ref("env_1");
    const c = mountController(() =>
      useTokensPanelController(environmentId),
    ).controller;

    const creating = c.create("deploy");
    const revoking = c.revoke(token);
    environmentId.value = "env_2";
    await nextTick();
    failCreate(new Error("late"));
    failRevoke(new Error("late"));

    await expect(creating).resolves.toBeUndefined();
    await expect(revoking).resolves.toBeUndefined();
    expect(c.actionError.value).toBeNull();
  });

  it("reports a failed revoke", async () => {
    vi.mocked(tokensApi.listTokens).mockResolvedValue([]);
    vi.mocked(tokensApi.revokeToken).mockRejectedValueOnce(new Error("no"));
    const c = makeController();

    await expect(c.revoke(token)).rejects.toThrow("revoke-failed");
    expect(c.actionError.value).toBe("Could not revoke the token.");
  });

  function stubClipboard() {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    return writeText;
  }

  it("forgets the copied name after two seconds", async () => {
    vi.useFakeTimers();
    stubClipboard();
    vi.mocked(tokensApi.listTokens).mockResolvedValue([token]);
    const c = makeController();
    await c.copyName(token);

    vi.advanceTimersByTime(1999);
    expect(c.copiedId.value).toBe("tok_1");
    vi.advanceTimersByTime(1);
    expect(c.copiedId.value).toBeNull();
  });

  it("marks nothing copied when the copy fails", async () => {
    stubClipboard().mockRejectedValueOnce(new Error("denied"));
    vi.mocked(tokensApi.listTokens).mockResolvedValue([token]);
    const c = makeController();

    await c.copyName(token);

    expect(c.copiedId.value).toBeNull();
  });
});
