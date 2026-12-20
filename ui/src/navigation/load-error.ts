import type { RouteLocationNormalized } from "vue-router";

/**
 * How browsers say a page's file didn't load. Chrome, Firefox and Safari
 * each word a failed `import()` differently, and Vite has its own message
 * for a stylesheet the page needed.
 */
const LOAD_ERROR =
  /dynamically imported module|Importing a module script failed|Unable to preload CSS/i;

/** Remembers which address the last reload was for, for this tab only. */
const RELOADED_FOR = "dopbase:reloaded-for";

/** What became of a navigation that failed. */
export type LoadErrorOutcome =
  /** Not a missing page file: someone else's error to handle. */
  | "ignored"
  /** The whole console is loading again at that address. */
  | "reloading"
  /** The file can't be reached now. The person stays where they are. */
  | "failed";

/** Whether `error` means a page's file couldn't be downloaded. */
export function isLoadError(error: unknown): boolean {
  return error instanceof Error && LOAD_ERROR.test(error.message);
}

/**
 * Handles a page whose file didn't load.
 *
 * A new deploy replaces the files, so the usual fix is to load the whole
 * console again at the address the person was going to: the fresh
 * `index.html` names the new files. That only helps when the server
 * answers. Offline, a reload would leave the person on the browser's own
 * error page, so the server is asked first.
 *
 * Each address gets one reload. If its file fails again the person stays
 * where they are, so a file that is really gone can't reload the tab
 * forever.
 */
export async function handleLoadError(
  error: unknown,
  to: RouteLocationNormalized,
): Promise<LoadErrorOutcome> {
  if (!isLoadError(error)) return "ignored";
  if (readMark() === to.fullPath) return "failed";
  if (!(await serverAnswers(to.fullPath))) return "failed";
  // Without the mark a missing file would reload the tab forever.
  if (!writeMark(to.fullPath)) return "failed";
  window.location.assign(to.fullPath);
  return "reloading";
}

/** A page opened, so a later failure may reload again. */
export function forgetReload(): void {
  try {
    sessionStorage.removeItem(RELOADED_FOR);
  } catch {
    // Storage is blocked. Nothing was written, so nothing to forget.
  }
}

/** Whether the server serves the console at `path` right now. */
async function serverAnswers(path: string): Promise<boolean> {
  try {
    const response = await fetch(path, { method: "HEAD", cache: "no-store" });
    return response.ok;
  } catch {
    return false;
  }
}

function readMark(): string | null {
  try {
    return sessionStorage.getItem(RELOADED_FOR);
  } catch {
    return null;
  }
}

function writeMark(path: string): boolean {
  try {
    sessionStorage.setItem(RELOADED_FOR, path);
    return true;
  } catch {
    return false;
  }
}
