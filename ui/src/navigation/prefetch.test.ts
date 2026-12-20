import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryHistory, createRouter } from "vue-router";
import type { RouteRecordNormalized } from "vue-router";
import { router as appRouter } from "~/router";
import type { Capability } from "~/services/access.api";
import { useAuthStore } from "~/stores/auth.store";
import { signInAs } from "~/tests/people";
import {
  installPrefetch,
  loadPages,
  prefetchRoute,
  routesFor,
} from "./prefetch";
import type { Visitor } from "./prefetch";

const account = (held: Capability[] = []): Visitor => ({
  kind: "account",
  can: (...wanted) => wanted.some((capability) => held.includes(capability)),
  has: () => true,
});

const names = (visitor: Visitor) =>
  routesFor(appRouter, visitor).map((record) => String(record.name));

describe("routesFor", () => {
  it("gives a visitor the sign-in page and nothing behind it", () => {
    expect(names({ kind: "guest" })).toEqual(["login"]);
  });

  it("gives an account the pages every account opens", () => {
    const pages = names(account());
    expect(pages).toEqual(
      expect.arrayContaining(["projects", "environment", "audit", "account"]),
    );
    expect(pages).not.toContain("users");
    expect(pages).not.toContain("backups");
  });

  it("adds the pages an account's capabilities open", () => {
    const pages = names(account(["users.view", "instance.backup"]));
    expect(pages).toEqual(expect.arrayContaining(["users", "user", "backups"]));
  });

  it("leaves out pages whose feature is off", () => {
    const visitor: Visitor = {
      kind: "account",
      can: () => true,
      has: () => false,
    };
    const pages = names(visitor);
    expect(pages).not.toContain("sso");
    expect(pages).not.toContain("groups");
    expect(pages).toContain("users");
  });

  it("never loads sign-in, setup or the fallback pages for an account", () => {
    const pages = names(account(["users.view"]));
    for (const name of ["login", "setup", "not-found", "no-access"]) {
      expect(pages).not.toContain(name);
    }
  });
});

describe("loadPages", () => {
  const record = (component: unknown) =>
    ({
      components: { default: component },
    }) as unknown as RouteRecordNormalized;

  it("starts each page's download", () => {
    const first = vi.fn(() => Promise.resolve({}));
    const second = vi.fn(() => Promise.resolve({}));
    loadPages([record(first), record(second)]);

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("skips a page that is already loaded and goes on to the next", () => {
    const lazy = vi.fn(() => Promise.resolve({}));
    loadPages([record({ render: () => null }), record(lazy)]);

    expect(lazy).toHaveBeenCalledTimes(1);
  });

  it("shrugs off a download that fails", async () => {
    const download = Promise.reject(new Error("offline"));
    const handled = vi.spyOn(download, "catch");
    loadPages([record(() => download)]);

    expect(handled).toHaveBeenCalledTimes(1);
    await expect(handled.mock.results[0]?.value).resolves.toBeUndefined();
  });
});

describe("prefetchRoute", () => {
  it("loads the page behind a link", () => {
    const users = vi.fn(() =>
      Promise.resolve({ default: { render: () => null } }),
    );
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: "/users", component: users }],
    });
    prefetchRoute(router, "/users");

    expect(users).toHaveBeenCalledTimes(1);
  });

  it("ignores a link the router can't resolve", () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: "/", component: { render: () => null } }],
    });
    expect(() => prefetchRoute(router, { name: "missing" })).not.toThrow();
  });
});

describe("installPrefetch", () => {
  const page = { render: () => null };
  let loaders: Record<string, ReturnType<typeof vi.fn>>;

  function makeRouter() {
    loaders = {
      login: vi.fn(() => Promise.resolve({ default: page })),
      projects: vi.fn(() => Promise.resolve({ default: page })),
      users: vi.fn(() => Promise.resolve({ default: page })),
    };
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: "/", component: page, meta: { public: true } },
        {
          path: "/login",
          name: "login",
          component: loaders.login,
          meta: { public: true, guestOnly: true },
        },
        { path: "/projects", name: "projects", component: loaders.projects },
        { path: "/users", name: "users", component: loaders.users },
      ],
    });
    installPrefetch(router);
    return router;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("requestIdleCallback", (work: () => void) =>
      setTimeout(work, 50),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("waits for the browser to go idle", async () => {
    signInAs([]);
    const router = makeRouter();
    await router.push("/");
    expect(loaders.projects).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(50);
    expect(loaders.projects).toHaveBeenCalledTimes(1);
    expect(loaders.users).not.toHaveBeenCalled();
    expect(loaders.login).not.toHaveBeenCalled();
  });

  it("loads only the sign-in page for a visitor", async () => {
    const router = makeRouter();
    await router.push("/");
    await vi.advanceTimersByTimeAsync(50);

    expect(loaders.login).toHaveBeenCalledTimes(1);
    expect(loaders.projects).not.toHaveBeenCalled();
  });

  it("loads the account's pages once a visitor signs in", async () => {
    const router = makeRouter();
    await router.push("/");
    await vi.advanceTimersByTimeAsync(50);

    signInAs(["users.view"]);
    await router.push("/projects");
    await vi.advanceTimersByTimeAsync(50);
    expect(loaders.users).toHaveBeenCalledTimes(1);
  });

  it("loads again when another account signs in on the tab", async () => {
    signInAs([], { adminId: "usr_one" });
    const router = makeRouter();
    await router.push("/");
    await vi.advanceTimersByTimeAsync(50);
    expect(loaders.users).not.toHaveBeenCalled();

    signInAs(["users.view"], { adminId: "usr_two" });
    await router.push("/projects");
    await vi.advanceTimersByTimeAsync(50);
    expect(loaders.users).toHaveBeenCalledTimes(1);
  });

  it("loads once per account, not on every page", async () => {
    signInAs([]);
    const router = makeRouter();
    await router.push("/");
    await vi.advanceTimersByTimeAsync(50);
    const onIdle = vi.fn();
    vi.stubGlobal("requestIdleCallback", onIdle);
    await router.push("/projects");
    await router.push("/");

    expect(onIdle).not.toHaveBeenCalled();
  });

  it("stays off when the browser asks to save data", async () => {
    vi.stubGlobal("navigator", {
      ...navigator,
      connection: { saveData: true },
    });
    signInAs([]);
    const router = makeRouter();
    await router.push("/");
    await vi.advanceTimersByTimeAsync(5_000);

    expect(loaders.projects).not.toHaveBeenCalled();
  });

  it("falls back to a timer where there is no idle callback", async () => {
    vi.stubGlobal("requestIdleCallback", undefined);
    signInAs([]);
    const router = makeRouter();
    await router.push("/");
    expect(loaders.projects).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1_000);
    expect(loaders.projects).toHaveBeenCalledTimes(1);
  });

  it("treats a signed-out tab as a visitor again", async () => {
    signInAs([]);
    const router = makeRouter();
    await router.push("/");
    await vi.advanceTimersByTimeAsync(50);

    expect(loaders.login).not.toHaveBeenCalled();
    useAuthStore().session = null;
    await router.push("/projects");
    await router.push("/");
    await vi.advanceTimersByTimeAsync(50);
    expect(loaders.login).toHaveBeenCalledTimes(1);
  });
});
