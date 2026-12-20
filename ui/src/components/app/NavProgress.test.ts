/* eslint-disable vue/one-component-per-file */
import { createApp, h, nextTick } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { failedPath, showProgress } from "~/navigation/progress";
import NavProgress from "./NavProgress.vue";

let app: ReturnType<typeof createApp> | null = null;
const page = { render: () => null };
const router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: "/", component: page },
    { path: "/billing", component: page },
  ],
});

async function mount(): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(NavProgress) });
  app.use(router);
  await router.push("/");
  app.mount(host);
  return host;
}

beforeEach(() => {
  showProgress.value = false;
  failedPath.value = null;
});

afterEach(() => {
  vi.restoreAllMocks();
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

const bar = (host: HTMLElement) =>
  host.querySelector('[data-testid="nav-progress"]');
// The dialog is teleported to the body.
const dialog = () =>
  document.body.querySelector<HTMLElement>(
    '[role="dialog"][aria-label="This page didn\'t load"]',
  );
const button = (name: string) =>
  [...(dialog()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(
    (element) => element.textContent?.trim() === name,
  );

describe("NavProgress", () => {
  it("shows nothing while no page is loading", async () => {
    const host = await mount();
    expect(bar(host)).toBeNull();
    expect(dialog()).toBeNull();
  });

  it("shows a progress bar while a page loads", async () => {
    const host = await mount();
    showProgress.value = true;
    await nextTick();

    expect(host.querySelector('[role="progressbar"]')).not.toBeNull();
  });

  it("loads the page that didn't load again in full", async () => {
    const assign = vi
      .spyOn(window.location, "assign")
      .mockImplementation(() => {});
    await mount();
    failedPath.value = "/billing";
    await nextTick();

    button("Try again")?.click();
    await nextTick();

    expect(assign).toHaveBeenCalledWith("/billing");
    expect(failedPath.value).toBeNull();
    expect(dialog()).toBeNull();
  });

  it("closes without leaving the current page", async () => {
    await mount();
    failedPath.value = "/billing";
    await nextTick();

    button("Close")?.click();
    await nextTick();

    expect(dialog()).toBeNull();
    expect(router.currentRoute.value.fullPath).toBe("/");
  });

  it("offers only Try again when the page that failed was the first one", async () => {
    const fresh = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: "/", component: page }],
    });
    const host = document.createElement("div");
    document.body.append(host);
    // No navigation has finished, as on a cold start whose page failed.
    app = createApp({ render: () => h(NavProgress) });
    app.use(fresh);
    app.mount(host);
    failedPath.value = "/users";
    await nextTick();

    expect(dialog()).not.toBeNull();
    expect(button("Close")).toBeUndefined();
    expect(button("Try again")).toBeDefined();
    // Escape can't leave an empty window behind either.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await nextTick();
    expect(failedPath.value).toBe("/users");
  });
  it("loads nothing when Try again comes after the failure cleared", async () => {
    const assign = vi
      .spyOn(window.location, "assign")
      .mockImplementation(() => {});
    await mount();
    failedPath.value = "/billing";
    await nextTick();
    const again = button("Try again")!;
    failedPath.value = null;
    again.click();
    expect(assign).not.toHaveBeenCalled();
  });
});
