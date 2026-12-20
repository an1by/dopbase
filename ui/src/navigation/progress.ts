import { ref, shallowRef } from "vue";
import type { RouteLocationNormalized, Router } from "vue-router";
import { forgetReload, handleLoadError } from "./load-error";

/**
 * How long a navigation may take before the bar shows. A page whose file
 * is already in the browser opens well inside it, so the bar never flashes.
 */
export const SHOW_AFTER = 150;

/** Where the router is headed while it waits for the page, or null. */
export const pendingRoute = shallowRef<RouteLocationNormalized | null>(null);

/** Whether the bar at the top of the window is showing. */
export const showProgress = ref(false);

/**
 * The address whose page couldn't be loaded, while the notice about it
 * shows. Null when there is nothing to say.
 */
export const failedPath = ref<string | null>(null);

/**
 * Installs the hooks that tell the person a click registered.
 *
 * A page is loaded on its first visit, and the router keeps the old page on
 * screen until the new one's file arrives. Over a slow network that looks
 * frozen, so while the router waits the menu can mark where it's going
 * ({@link pendingRoute}) and, after {@link SHOW_AFTER}, a bar shows
 * ({@link showProgress}).
 *
 * Install it before the other guards, so the bar also covers the first
 * "who is signed in" request on a cold start.
 */
export function installNavigationProgress(router: Router): void {
  let timer: ReturnType<typeof setTimeout> | undefined;

  /**
   * Whether `to` is the navigation the bar is showing for. A guard's
   * redirect ends as a new location that remembers the one it came from:
   * when it lands on the page already open, the router reports it without
   * running `beforeEach` for it again.
   */
  function isPending(to: RouteLocationNormalized): boolean {
    const pending = pendingRoute.value;
    return (
      pending !== null && (to === pending || to.redirectedFrom === pending)
    );
  }

  // Only the latest navigation may clear the state: a second click while
  // the first is loading cancels the first, and that must not hide the bar.
  function finish(to: RouteLocationNormalized): void {
    if (!isPending(to)) return;
    clearTimeout(timer);
    pendingRoute.value = null;
    showProgress.value = false;
  }

  router.beforeEach((to) => {
    pendingRoute.value = to;
    failedPath.value = null;
    clearTimeout(timer);
    timer = setTimeout(() => {
      showProgress.value = true;
    }, SHOW_AFTER);
  });

  router.afterEach((to, _from, failure) => {
    finish(to);
    if (!failure) forgetReload();
  });

  router.onError(async (error, to) => {
    // A navigation someone has already moved on from is not worth a word.
    if (to !== pendingRoute.value) return;
    finish(to);
    if ((await handleLoadError(error, to)) === "failed") {
      failedPath.value = to.fullPath;
    }
  });
}
