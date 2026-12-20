import { ref } from "vue";
import { errorMessage } from "~/services/api-errors";
import { startSsoReauth } from "~/services/auth.api";
import { onReauthenticationRequired } from "~/services/http.client";
import { useAuthStore } from "~/stores/auth.store";
import { ssoErrorMessage } from "~/utils/sso";

const isOpen = ref(false);
const error = ref<string | null>(null);
const submitting = ref(false);
/** True while a single sign-on tab is waiting for the user. */
const confirmingWithSso = ref(false);
/** Why the dialog is asking, when the caller says; otherwise a default. */
const reason = ref<string | null>(null);
/** Aborts an in-flight SSO wait when the user clicks Cancel. */
let cancelSsoWait: (() => void) | null = null;

interface PendingOperation {
  action: () => Promise<void>;
  resolve: () => void;
  reject: (cause: unknown) => void;
  signal?: AbortSignal;
  abort?: () => void;
}

const pending: PendingOperation[] = [];

/** Same-origin channel used by `/sso/confirmed` to report back immediately. */
export const SSO_REAUTH_CHANNEL = "dopbase-sso-reauth";
/** How often the page checks whether the tab confirmed the session. */
export const SSO_POLL_MS = 1000;
/** Give up after this long, in case the tab was left open. */
const SSO_TIMEOUT_MS = 5 * 60 * 1000;

interface SsoReauthMessage {
  ok: boolean;
  reason: string | null;
}

function parseSsoReauthMessage(data: unknown): SsoReauthMessage | null {
  if (!data || typeof data !== "object" || !("ok" in data)) return null;
  const record = data as Record<string, unknown>;
  return {
    ok: Boolean(record.ok),
    reason: typeof record.reason === "string" ? record.reason : null,
  };
}

/** Open the dialog. Requests that opt out of auth events call this. */
export function requestConfirmation(why: string | null = null): void {
  error.value = null;
  reason.value = why;
  isOpen.value = true;
  // Refresh which confirmations this account can use. Best effort: the
  // password form still shows if it fails.
  try {
    void useAuthStore()
      .fetchSession()
      .catch(() => undefined);
  } catch {
    // No active store outside the app, as in isolated tests.
  }
}

// One listener serves every caller. Mounting a panel no longer grows the
// HTTP client's global listener set.
onReauthenticationRequired(() => requestConfirmation());

function isChallenge(cause: unknown): boolean {
  return (
    cause instanceof Object &&
    "status" in cause &&
    (cause as { status: number }).status === 403 &&
    "hasCode" in cause &&
    (cause as { hasCode: (code: string) => boolean }).hasCode(
      "RECENT_AUTHENTICATION_REQUIRED",
    )
  );
}

/** The session itself ended, so confirming cannot help. */
function isSignedOut(cause: unknown): boolean {
  return (
    cause instanceof Object &&
    "status" in cause &&
    (cause as { status: number }).status === 401
  );
}

function cancellation(): DOMException {
  return new DOMException(
    "The reauthentication operation was cancelled.",
    "AbortError",
  );
}

export function useReauthentication() {
  const auth = useAuthStore();

  /** Close the dialog and re-run every action that was waiting for it. */
  async function resumePending(): Promise<void> {
    isOpen.value = false;
    const operations = pending.splice(0);
    await Promise.allSettled(
      operations.map(async (operation) => {
        if (operation.abort) {
          operation.signal?.removeEventListener("abort", operation.abort);
        }
        if (operation.signal?.aborted) {
          operation.reject(cancellation());
          return;
        }
        try {
          await operation.action();
          operation.resolve();
        } catch (cause) {
          operation.reject(cause);
        }
      }),
    );
  }

  /** Close the dialog and fail every waiting action with `cause`. */
  function rejectPending(cause: () => unknown): void {
    isOpen.value = false;
    error.value = null;
    for (const operation of pending.splice(0)) {
      if (operation.abort) {
        operation.signal?.removeEventListener("abort", operation.abort);
      }
      operation.reject(cause());
    }
  }

  /**
   * The server answers 401 both for a wrong password and for a session that
   * ended, so ask it which. Quiet, like the confirmation itself: an ended
   * session goes to the waiting actions, whose pages send people to sign in.
   */
  async function sessionEnded(): Promise<boolean> {
    try {
      await auth.fetchSession({ quiet: true });
      return false;
    } catch (check) {
      return isSignedOut(check);
    }
  }

  async function submit(password: string): Promise<boolean> {
    submitting.value = true;
    error.value = null;
    try {
      await auth.reauthenticate(password);
    } catch (cause) {
      const ended = isSignedOut(cause) && (await sessionEnded());
      submitting.value = false;
      // A session that ended meanwhile is not a wrong password: hand the
      // 401 to the waiting actions so their page can send people to sign in.
      if (ended) rejectPending(() => cause);
      else
        error.value = errorMessage(
          cause,
          "Could not confirm your password. Try again.",
        );
      return false;
    }
    submitting.value = false;
    await resumePending();
    return true;
  }

  /**
   * Confirm at the identity provider in a new tab so in-memory edits (such as
   * the `.env` editor buffer) stay intact in this tab. Call straight from a
   * click so browsers allow opening the tab.
   */
  async function confirmWithSso(): Promise<boolean> {
    error.value = null;
    const tab = window.open("about:blank", "_blank");
    if (!tab) {
      error.value = "Allow new tabs for this site, then try again.";
      return false;
    }
    confirmingWithSso.value = true;
    const waitScope = new AbortController();
    let wake: (() => void) | null = null;
    const broadcast: { result: SsoReauthMessage | null } = { result: null };
    const channel =
      typeof BroadcastChannel === "undefined"
        ? null
        : new BroadcastChannel(SSO_REAUTH_CHANNEL);
    if (channel) {
      channel.onmessage = (event: MessageEvent<unknown>) => {
        const parsed = parseSsoReauthMessage(event.data);
        if (parsed) {
          broadcast.result = parsed;
          wake?.();
        }
      };
    }
    cancelSsoWait = () => {
      waitScope.abort();
      wake?.();
      if (!tab.closed) tab.close();
    };
    const sleep = (ms: number): Promise<void> =>
      new Promise((resolve) => {
        if (waitScope.signal.aborted || broadcast.result) {
          resolve();
          return;
        }
        const timer = setTimeout(() => {
          wake = null;
          resolve();
        }, ms);
        wake = () => {
          clearTimeout(timer);
          wake = null;
          resolve();
        };
      });
    try {
      const authorizeUrl = await startSsoReauth();
      if (waitScope.signal.aborted) {
        if (!tab.closed) tab.close();
        return false;
      }
      tab.location.href = authorizeUrl;
      const deadline = Date.now() + SSO_TIMEOUT_MS;
      while (Date.now() < deadline) {
        await sleep(SSO_POLL_MS);
        if (waitScope.signal.aborted) return false;
        // Consume the message so later sleeps wait again: an `ok` whose
        // session check fails must not turn the loop into a request storm.
        const message = broadcast.result;
        broadcast.result = null;
        if (message && !message.ok) {
          error.value =
            ssoErrorMessage(message.reason) ??
            "Single sign-on didn't work. Try again.";
          return false;
        }
        try {
          await auth.fetchSession();
        } catch (cause) {
          // Only a session that ended stops the wait. A dropped connection
          // or a 502 on one check says nothing about the sign-in tab.
          if (isSignedOut(cause)) throw cause;
          continue;
        }
        if (waitScope.signal.aborted) return false;
        if (auth.session?.recentAuthentication) {
          if (!tab.closed) tab.close();
          await resumePending();
          return true;
        }
        // `tab.closed` is not a stop signal: providers that send
        // `Cross-Origin-Opener-Policy: same-origin` (Google does) sever the
        // opener, and the tab then reads as closed while the user signs in.
        // Cancel and the timeout end the wait instead.
      }
      if (!tab.closed) tab.close();
      error.value = "Confirmation timed out. Try again.";
      return false;
    } catch (cause) {
      if (!tab.closed) tab.close();
      if (waitScope.signal.aborted) return false;
      if (isSignedOut(cause)) rejectPending(() => cause);
      else error.value = "Could not start single sign-on. Try again.";
      return false;
    } finally {
      channel?.close();
      cancelSsoWait = null;
      confirmingWithSso.value = false;
    }
  }

  function dismiss(): void {
    if (submitting.value) return;
    cancelSsoWait?.();
    rejectPending(cancellation);
  }

  /** Resolves only when the operation completes, including a parked retry. */
  async function runWithReauth(
    action: () => Promise<void>,
    signal?: AbortSignal,
    onPark?: () => void,
  ): Promise<void> {
    if (signal?.aborted) throw cancellation();
    try {
      await action();
    } catch (cause) {
      if (!isChallenge(cause)) throw cause;
      if (signal?.aborted) throw cancellation();
      onPark?.();
      // A request that opted out of auth events never opened the dialog, and
      // a parked action with no dialog would wait forever.
      if (!isOpen.value) requestConfirmation();
      await new Promise<void>((resolve, reject) => {
        const operation: PendingOperation = { action, resolve, reject, signal };
        if (signal) {
          operation.abort = () => {
            const index = pending.indexOf(operation);
            if (index >= 0) pending.splice(index, 1);
            reject(cancellation());
          };
          signal.addEventListener("abort", operation.abort, { once: true });
        }
        pending.push(operation);
      });
    }
  }

  return {
    isOpen,
    error,
    reason,
    submitting,
    confirmingWithSso,
    submit,
    confirmWithSso,
    dismiss,
    runWithReauth,
  };
}
