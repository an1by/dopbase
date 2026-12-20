import { createApp, h } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import { afterEach, describe, expect, it } from "vitest";
import DbTabNav from "./DbTabNav.vue";

let app: ReturnType<typeof createApp> | null = null;

async function mount(active: string): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({
    render: () => h(DbTabNav, { tabs, active, label: "Account sections" }),
  });
  const empty = { render: () => null };
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/users/:userId", name: "user", component: empty },
      {
        path: "/users/:userId/access",
        name: "user-access",
        component: empty,
      },
    ],
  });
  await router.push("/users/usr_maya");
  app.use(router);
  app.mount(host);
  return host;
}

const tabs = [
  {
    key: "overview",
    label: "Overview",
    to: { name: "user", params: { userId: "usr_maya" } },
  },
  {
    key: "access",
    label: "Access",
    to: { name: "user-access", params: { userId: "usr_maya" } },
  },
];

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("DbTabNav", () => {
  it("renders each tab as a link with its own address", async () => {
    const host = await mount("overview");
    const nav = host.querySelector("nav")!;
    expect(nav.getAttribute("aria-label")).toBe("Account sections");
    const links = Array.from(nav.querySelectorAll("a"));
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/users/usr_maya",
      "/users/usr_maya/access",
    ]);
  });

  it("marks only the active tab as the current page", async () => {
    const host = await mount("access");
    const links = Array.from(host.querySelectorAll("a"));
    expect(links.map((link) => link.getAttribute("aria-current"))).toEqual([
      null,
      "page",
    ]);
  });
});
