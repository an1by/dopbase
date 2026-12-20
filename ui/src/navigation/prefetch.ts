import { loadRouteLocation } from "vue-router";
import type {
  RouteLocationRaw,
  RouteRecordNormalized,
  Router,
} from "vue-router";
import { useAuthStore } from "~/stores/auth.store";
import { canOpen } from "./access-map";
import type { CapabilityCheck, FeatureCheck } from "./access-map";

/** Who is looking: a signed-in account, by what it may open, or a visitor. */
export type Visitor =
  | { kind: "guest" }
  | { kind: "account"; can: CapabilityCheck; has: FeatureCheck };

/** How long the browser may stay busy before the pages load anyway. */
const IDLE_TIMEOUT = 2_000;

/** Routes no one needs ahead of time. */
const SKIPPED = new Set(["not-found", "no-access"]);

/**
 * The routes whose pages `visitor` may open, by the guard's own rules. A
 * visitor gets the sign-in pages; someone signed in gets the pages their
 * capabilities open, and never the sign-in or setup pages.
 */
export function routesFor(
  router: Router,
  visitor: Visitor,
): RouteRecordNormalized[] {
  return router.getRoutes().filter(({ name, meta }) => {
    if (typeof name !== "string" || SKIPPED.has(name)) return false;
    if (visitor.kind === "guest") return meta.guestOnly === true;
    return !meta.public && canOpen(meta.page ?? name, visitor.can, visitor.has);
  });
}

/**
 * Starts downloading the page file behind each route. A route loaded on
 * first visit holds a function that imports it; the browser keeps what it
 * fetched, so the click later finds it there. A failure is ignored: the
 * click will ask again.
 */
export function loadPages(records: RouteRecordNormalized[]): void {
  for (const record of records) {
    for (const component of Object.values(record.components ?? {})) {
      if (typeof component === "function") {
        Promise.resolve((component as () => unknown)()).catch(() => {});
      }
    }
  }
}

/** Starts downloading the page behind a link, for hover, focus and touch. */
export function prefetchRoute(router: Router, to: RouteLocationRaw): void {
  try {
    loadRouteLocation(router.resolve(to)).catch(() => {});
  } catch {
    // A link the router can't resolve opens nothing, so there's nothing to load.
  }
}

/**
 * Loads, in the background, the pages the current visitor may open.
 *
 * It waits for the first page to open and for the browser to go idle, so it
 * never competes with what the person is looking at. It runs once for a
 * guest and once for each account signed in on the tab. It stays off when
 * the browser asks to save data.
 */
export function installPrefetch(router: Router): void {
  const done = new Set<string>();
  router.afterEach((_to, _from, failure) => {
    if (failure || savesData()) return;
    const auth = useAuthStore();
    const session = auth.session;
    const key = session ? `account:${session.adminId}` : "guest";
    if (done.has(key)) return;
    done.add(key);
    const visitor: Visitor = session
      ? { kind: "account", can: auth.can, has: auth.hasFeature }
      : { kind: "guest" };
    whenIdle(() => loadPages(routesFor(router, visitor)));
  });
}

/** Whether the browser asks pages to use less data. */
function savesData(): boolean {
  const connection = (
    navigator as Navigator & { connection?: { saveData?: boolean } }
  ).connection;
  return connection?.saveData === true;
}

/** Runs `work` once the browser has nothing better to do. */
function whenIdle(work: () => void): void {
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(work, { timeout: IDLE_TIMEOUT });
  } else {
    // Safari has no idle callback.
    setTimeout(work, IDLE_TIMEOUT / 2);
  }
}
