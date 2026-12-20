import { defineComponent } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { installRouterGuards } from "./router.guards";

const { capabilities, store } = vi.hoisted(() => {
  const capabilities = new Set<string>();
  const store = {
    bootstrapState: "ready",
    isAuthenticated: true,
    loadBootstrapStatus: async () => {},
    fetchSession: async () => {},
    can: (...needed: string[]) => needed.some((cap) => capabilities.has(cap)),
    hasFeature: () => true,
  };
  return { capabilities, store };
});

vi.mock("~/stores/auth.store", () => ({
  useAuthStore: () => store,
}));

const Page = defineComponent({ render: () => null });

function makeRouter() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/projects", name: "projects", component: Page },
      {
        path: "/setup",
        name: "setup",
        component: Page,
        meta: { public: true, setupOnly: true },
      },
      {
        path: "/login",
        name: "login",
        component: Page,
        meta: { public: true, guestOnly: true },
      },
      { path: "/backups", name: "backups", component: Page },
      { path: "/users", name: "users", component: Page },
      {
        path: "/users/:userId",
        name: "user",
        component: Page,
        meta: { page: "users" },
      },
      {
        path: "/:pathMatch(.*)*",
        name: "not-found",
        component: Page,
        meta: { public: true },
      },
      { path: "/:pathMatch(.*)*", name: "no-access", component: Page },
    ],
  });
  installRouterGuards(router);
  return router;
}

beforeEach(() => {
  capabilities.clear();
  store.bootstrapState = "ready";
  store.isAuthenticated = true;
  store.loadBootstrapStatus = async () => {};
  store.fetchSession = async () => {};
});

describe("installRouterGuards", () => {
  it("shows No access at the address of a page the account can't open", async () => {
    const router = makeRouter();

    await router.push("/backups?from=link#latest");

    expect(router.currentRoute.value.name).toBe("no-access");
    expect(router.currentRoute.value.fullPath).toBe(
      "/backups?from=link#latest",
    );
  });

  it("opens the page once the account holds its capability", async () => {
    capabilities.add("users.view");
    const router = makeRouter();

    await router.push("/users");

    expect(router.currentRoute.value.name).toBe("users");
  });

  it("opens pages that need no capability", async () => {
    const router = makeRouter();

    await router.push("/projects");

    expect(router.currentRoute.value.name).toBe("projects");
  });

  it("still sends unknown addresses to not-found", async () => {
    const router = makeRouter();

    await router.push("/workspace");

    expect(router.currentRoute.value.name).toBe("not-found");
  });

  it("gates a detail page by the page it belongs to", async () => {
    const router = makeRouter();

    await router.push("/users/usr_1");
    expect(router.currentRoute.value.name).toBe("no-access");

    capabilities.add("users.view");
    await router.push("/users/usr_2");
    expect(router.currentRoute.value.name).toBe("user");
  });

  it("loads the bootstrap status only once", async () => {
    store.bootstrapState = "unknown";
    const load = vi.fn(async () => {
      store.bootstrapState = "ready";
    });
    store.loadBootstrapStatus = load;
    const router = makeRouter();

    await router.push("/projects");
    await router.push("/users");

    expect(load).toHaveBeenCalledTimes(1);
  });

  it("sends a fresh server to setup", async () => {
    store.bootstrapState = "unknown";
    store.loadBootstrapStatus = async () => {
      store.bootstrapState = "setupRequired";
    };
    const router = makeRouter();

    await router.push("/projects");
    expect(router.currentRoute.value.name).toBe("setup");
  });

  it("keeps setup closed once the server is set up", async () => {
    const router = makeRouter();

    await router.push("/setup");
    expect(router.currentRoute.value.name).toBe("projects");
  });

  it("sends a visitor without a session to sign in, keeping the address", async () => {
    store.isAuthenticated = false;
    store.fetchSession = async () => {
      throw new Error("401");
    };
    const router = makeRouter();

    await router.push("/projects?tab=1");
    expect(router.currentRoute.value.name).toBe("login");
    expect(router.currentRoute.value.query.redirect).toBe("/projects?tab=1");
  });

  it("restores a session from the cookie before opening the page", async () => {
    store.isAuthenticated = false;
    const restore = vi.fn(async () => {
      store.isAuthenticated = true;
    });
    store.fetchSession = restore;
    const router = makeRouter();

    await router.push("/projects");

    expect(restore).toHaveBeenCalledTimes(1);
    expect(router.currentRoute.value.name).toBe("projects");
  });

  it("keeps signed-in people off login", async () => {
    const router = makeRouter();

    await router.push("/login");

    expect(router.currentRoute.value.name).toBe("projects");
  });
});
