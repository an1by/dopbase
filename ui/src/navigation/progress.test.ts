import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryHistory, createRouter } from "vue-router";
import type { Router } from "vue-router";
import { handleLoadError, forgetReload } from "./load-error";
import {
  failedPath,
  installNavigationProgress,
  pendingRoute,
  SHOW_AFTER,
  showProgress,
} from "./progress";

vi.mock("./load-error", () => ({
  handleLoadError: vi.fn(),
  forgetReload: vi.fn(),
}));

const Page = { render: () => null };

/** A page whose file arrives when the test says so. */
function slowPage() {
  let arrive!: () => void;
  let fail!: (error: Error) => void;
  const file = new Promise<{ default: typeof Page }>((resolve, reject) => {
    arrive = () => resolve({ default: Page });
    fail = reject;
  });
  return { load: () => file, arrive, fail };
}

let router: Router;
let billing: ReturnType<typeof slowPage>;
let account: ReturnType<typeof slowPage>;

beforeEach(async () => {
  vi.useFakeTimers();
  pendingRoute.value = null;
  showProgress.value = false;
  failedPath.value = null;
  vi.mocked(handleLoadError).mockReset().mockResolvedValue("ignored");
  vi.mocked(forgetReload).mockReset();

  billing = slowPage();
  account = slowPage();
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", component: Page },
      { path: "/workspaces", component: Page },
      { path: "/billing", component: () => billing.load() },
      { path: "/account", component: () => account.load() },
      { path: "/closed", component: Page, beforeEnter: () => false },
      // Like the guard sending a signed-in person from /login to Projects.
      { path: "/home", component: Page, beforeEnter: () => "/" },
      { path: "/elsewhere", component: Page, beforeEnter: () => "/workspaces" },
    ],
  });
  installNavigationProgress(router);
  await router.push("/");
  // The setup push opened a page too; only the test's own clicks count.
  vi.mocked(forgetReload).mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

/** Lets the router's own promises settle. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

describe("navigation progress", () => {
  it("marks where the router is going as soon as the click lands", async () => {
    void router.push("/billing");
    await settle();

    expect(pendingRoute.value?.fullPath).toBe("/billing");
    expect(router.currentRoute.value.fullPath).toBe("/");
  });

  it("shows the bar only once the page has kept the person waiting", async () => {
    void router.push("/billing");
    await vi.advanceTimersByTimeAsync(SHOW_AFTER - 1);
    expect(showProgress.value).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(showProgress.value).toBe(true);
  });

  it("clears the mark and the bar once the page opens", async () => {
    const done = router.push("/billing");
    await vi.advanceTimersByTimeAsync(SHOW_AFTER);
    billing.arrive();
    await done;

    expect(router.currentRoute.value.fullPath).toBe("/billing");
    expect(pendingRoute.value).toBeNull();
    expect(showProgress.value).toBe(false);
  });

  it("forgets the reload mark once the page opens", async () => {
    const done = router.push("/billing");
    billing.arrive();
    await done;

    expect(forgetReload).toHaveBeenCalledTimes(1);
  });

  it("keeps the reload mark when a guard stops the navigation", async () => {
    await router.push("/closed");

    expect(forgetReload).not.toHaveBeenCalled();
  });

  it("never shows the bar for a page that opens at once", async () => {
    await router.push("/workspaces");
    await vi.advanceTimersByTimeAsync(SHOW_AFTER * 2);

    expect(showProgress.value).toBe(false);
    expect(pendingRoute.value).toBeNull();
  });

  it("clears when a guard stops the navigation", async () => {
    await router.push("/closed");
    await vi.advanceTimersByTimeAsync(SHOW_AFTER * 2);

    expect(router.currentRoute.value.fullPath).toBe("/");
    expect(pendingRoute.value).toBeNull();
    expect(showProgress.value).toBe(false);
  });

  it("clears when a guard sends the person somewhere else", async () => {
    await router.push("/elsewhere");
    await vi.advanceTimersByTimeAsync(SHOW_AFTER * 2);

    expect(router.currentRoute.value.fullPath).toBe("/workspaces");
    expect(pendingRoute.value).toBeNull();
    expect(showProgress.value).toBe(false);
  });

  it("clears when a guard sends the person back to the page they are on", async () => {
    await router.push("/home");
    await vi.advanceTimersByTimeAsync(SHOW_AFTER * 2);

    expect(router.currentRoute.value.fullPath).toBe("/");
    expect(pendingRoute.value).toBeNull();
    expect(showProgress.value).toBe(false);
  });

  it("keeps the bar for a second click made while the first loads", async () => {
    void router.push("/billing");
    await vi.advanceTimersByTimeAsync(SHOW_AFTER);
    const second = router.push("/account");
    await settle();
    // The first page arrives, but the person has moved on.
    billing.arrive();
    await settle();

    expect(pendingRoute.value?.fullPath).toBe("/account");
    await vi.advanceTimersByTimeAsync(SHOW_AFTER);
    expect(showProgress.value).toBe(true);

    account.arrive();
    await second;
    expect(router.currentRoute.value.fullPath).toBe("/account");
    expect(showProgress.value).toBe(false);
  });

  it("hands a failed page to the load-error handling and says so", async () => {
    vi.mocked(handleLoadError).mockResolvedValue("failed");
    const done = router.push("/billing").catch(() => {});
    await vi.advanceTimersByTimeAsync(SHOW_AFTER);
    const error = new TypeError("Failed to fetch dynamically imported module");
    billing.fail(error);
    await done;
    await settle();

    expect(handleLoadError).toHaveBeenCalledWith(
      error,
      expect.objectContaining({ fullPath: "/billing" }),
    );
    expect(showProgress.value).toBe(false);
    expect(pendingRoute.value).toBeNull();
    expect(failedPath.value).toBe("/billing");
  });

  it("says nothing while the console reloads", async () => {
    vi.mocked(handleLoadError).mockResolvedValue("reloading");
    const done = router.push("/billing").catch(() => {});
    billing.fail(new TypeError("Failed to fetch dynamically imported module"));
    await done;
    await settle();

    expect(failedPath.value).toBeNull();
  });

  it("drops the notice on the next click", async () => {
    failedPath.value = "/billing";
    await router.push("/workspaces");

    expect(failedPath.value).toBeNull();
  });
});
