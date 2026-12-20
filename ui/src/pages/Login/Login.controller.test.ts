import { beforeEach, describe, expect, it, vi } from "vitest";
import { useQueryCache } from "@pinia/colada";
import { keys } from "~/queries/keys";
import { freshPinia } from "~/tests/pinia";
import { useLoginController } from "./Login.controller";
import { mountController } from "~/tests/mount-controller";
import { settle } from "~/tests/people";
import * as authApi from "~/services/auth.api";
import { ApiError } from "~/services/http.client";
import { useAuthStore } from "~/stores/auth.store";
import { browserSession } from "~/tests/browser-session";

const { routerPush, routeQuery } = vi.hoisted(() => ({
  routerPush: vi.fn(),
  routeQuery: {} as Record<string, unknown>,
}));

vi.mock("vue-router", () => ({
  useRouter: () => ({ push: routerPush }),
  useRoute: () => ({ query: routeQuery }),
}));

vi.mock("~/services/auth.api");
vi.mock("~/services/health.api", () => ({
  fetchHealth: vi.fn().mockResolvedValue({
    product: "dopbase",
    version: "0.2.0",
    apiVersion: "v1",
    status: "ok",
  }),
}));

beforeEach(() => {
  freshPinia();
  routerPush.mockReset();
  routeQuery.redirect = undefined;
  routeQuery.sso_error = undefined;
  routeQuery.password = undefined;
});

function login() {
  return mountController(useLoginController).controller;
}

describe("useLoginController", () => {
  it("blocks empty submissions with field errors", async () => {
    const c = login();
    await c.submit();
    expect(c.fieldErrors.value).toEqual({
      email: "Enter your email address.",
      password: "Enter your password.",
    });
    expect(authApi.login).not.toHaveBeenCalled();
  });

  it("rejects malformed emails locally", async () => {
    const c = login();
    c.email.value = "not-an-email";
    c.password.value = "pw";
    await c.submit();
    expect(c.fieldErrors.value.email).toBe("Enter a valid email address.");
    expect(authApi.login).not.toHaveBeenCalled();
  });

  it("signs in and routes to projects", async () => {
    vi.mocked(authApi.login).mockResolvedValueOnce(browserSession());
    const c = login();
    c.email.value = "A@B.C";
    c.password.value = "pw";
    await c.submit();
    expect(authApi.login).toHaveBeenCalledExactlyOnceWith({
      email: "a@b.c",
      password: "pw",
      sessionKind: "browser",
    });
    expect(routerPush).toHaveBeenCalledWith({ name: "projects" });
    const store = useAuthStore();
    expect(store.isAuthenticated).toBe(true);
  });

  it("stays busy until the next page has opened", async () => {
    vi.mocked(authApi.login).mockResolvedValueOnce(browserSession());
    let open!: () => void;
    routerPush.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        open = resolve;
      }),
    );
    const c = login();
    c.email.value = "a@b.c";
    c.password.value = "pw";
    const done = c.submit();
    await vi.waitFor(() => expect(routerPush).toHaveBeenCalled());
    expect(c.submitting.value).toBe(true);

    open();
    await done;
    expect(c.submitting.value).toBe(false);
  });

  it("stops being busy when the next page fails to open", async () => {
    vi.mocked(authApi.login).mockResolvedValueOnce(browserSession());
    routerPush.mockRejectedValueOnce(new Error("offline"));
    const c = login();
    c.email.value = "a@b.c";
    c.password.value = "pw";

    await expect(c.submit()).resolves.toBeUndefined();
    expect(c.submitting.value).toBe(false);
    expect(c.formError.value).toBeNull();
  });

  it.each(["/projects/default/acme/staging", "/projects/p/acme/e/env_1", "/audit"])(
    "routes to the safe internal redirect target %s after sign-in",
    async (redirect) => {
      routeQuery.redirect = redirect;
      vi.mocked(authApi.login).mockResolvedValueOnce(browserSession());
      const c = login();
      c.email.value = "a@b.c";
      c.password.value = "pw";
      await c.submit();
      expect(routerPush).toHaveBeenCalledWith(redirect);
    },
  );

  it("ignores cross-origin and protocol-relative redirect targets", async () => {
    vi.mocked(authApi.login).mockResolvedValue(browserSession());
    for (const redirect of [
      "https://evil.example.test/phish",
      "//evil.example.test/phish",
      "javascript:alert(1)",
    ]) {
      routerPush.mockReset();
      routeQuery.redirect = redirect;
      const c = login();
      c.email.value = "a@b.c";
      c.password.value = "pw";
      await c.submit();
      expect(routerPush).toHaveBeenCalledWith({ name: "projects" });
    }
  });

  it("maps EMAIL_INVALID to the email field", async () => {
    vi.mocked(authApi.login).mockRejectedValueOnce(
      new ApiError(422, { EMAIL_INVALID: "Please use proper email" }),
    );
    const c = login();
    c.email.value = "a@b.c";
    c.password.value = "pw";
    await c.submit();
    expect(c.fieldErrors.value.email).toBe("Enter a valid email address.");
    expect(c.formError.value).toBeNull();
  });

  it("shows the server's wording for a wrong email or password", async () => {
    // The server says the same for an unknown email and a wrong password,
    // and adds how many tries are left.
    vi.mocked(authApi.login).mockRejectedValueOnce(
      new ApiError(401, {
        AUTHENTICATION_INVALID:
          "Email or password is wrong. 2 more tries, then a 5-minute pause.",
      }),
    );
    const c = login();
    c.email.value = "a@b.c";
    c.password.value = "pw";
    await c.submit();
    expect(c.formError.value).toBe(
      "Email or password is wrong. 2 more tries, then a 5-minute pause.",
    );
    expect(c.fieldErrors.value.email).toBeUndefined();
  });

  it("falls back to a plain message when the server sends none", async () => {
    vi.mocked(authApi.login).mockRejectedValueOnce(new Error("offline"));
    const c = login();
    c.email.value = "a@b.c";
    c.password.value = "pw";
    await c.submit();
    expect(c.formError.value).toBe("Email or password is wrong.");
  });

  it("says how long to wait once sign-in is paused", async () => {
    vi.mocked(authApi.login).mockRejectedValueOnce(
      new ApiError(429, {
        RATE_LIMITED: "Too many tries. Wait 5 minutes, then try again.",
      }),
    );
    const c = login();
    c.email.value = "a@b.c";
    c.password.value = "pw";
    await c.submit();
    expect(c.formError.value).toBe(
      "Too many tries. Wait 5 minutes, then try again.",
    );
  });

  it("names the server's version for the page", async () => {
    const c = login();
    await c.loadMethods();
    await new Promise((resolve) => setTimeout(resolve));
    expect(c.version.value).toBe("0.2.0");
  });

  it("keeps nothing read before sign-in once the page closes", async () => {
    const { unmount } = mountController(useLoginController);
    // This test's own cache: a timer left by an earlier test can make
    // another Pinia the active one meanwhile.
    const cache = useQueryCache();
    await settle();
    expect(cache.getEntries({ key: keys.public.root })).toHaveLength(2);

    unmount();
    await settle();

    expect(cache.getEntries({ key: keys.public.root })).toHaveLength(0);
  });

  it("notices Caps Lock from key events in the password field", () => {
    const c = login();
    const press = (on: boolean) =>
      ({
        getModifierState: (key: string) => key === "CapsLock" && on,
      }) as unknown as KeyboardEvent;
    c.trackCapsLock(press(true));
    expect(c.capsLock.value).toBe(true);
    c.trackCapsLock(press(false));
    expect(c.capsLock.value).toBe(false);
  });

  it("waits for the server before offering sign-in options", () => {
    expect(login().methodsLoaded.value).toBe(false);
  });

  it("names the single sign-on provider the server has on", async () => {
    vi.mocked(authApi.fetchAuthMethods).mockResolvedValueOnce({
      password: true,
      passwordForm: true,
      sso: { name: "Acme SSO" },
      cliBrowser: true,
    });
    const c = login();
    await c.loadMethods();
    expect(c.methodsLoaded.value).toBe(true);
    expect(c.ssoName.value).toBe("Acme SSO");
  });

  it("offers only the password form on a server without the methods endpoint", async () => {
    vi.mocked(authApi.fetchAuthMethods).mockRejectedValueOnce(
      new ApiError(404, { NOT_FOUND: "missing" }),
    );
    const c = login();
    await c.loadMethods();
    expect(c.methodsLoaded.value).toBe(true);
    expect(c.ssoName.value).toBeNull();
    expect(c.showPasswordForm.value).toBe(true);
  });

  it("starts single sign-on with the safe redirect", () => {
    routeQuery.redirect = "/projects/p/api";
    void login().ssoHref.value;
    expect(authApi.ssoStartUrl).toHaveBeenLastCalledWith("/projects/p/api");
  });

  it("starts single sign-on without a redirect to another site", () => {
    routeQuery.redirect = "https://evil.example";
    void login().ssoHref.value;
    expect(authApi.ssoStartUrl).toHaveBeenLastCalledWith(undefined);
  });

  it("explains why a single sign-on attempt failed", () => {
    routeQuery.sso_error = "account_disabled";
    expect(login().ssoError.value).toMatch(/account is disabled/);
  });

  it("says when password sign-in is turned off", async () => {
    vi.mocked(authApi.login).mockRejectedValueOnce(
      new ApiError(403, { PASSWORD_LOGIN_DISABLED: "turned off" }),
    );
    vi.mocked(authApi.fetchAuthMethods).mockResolvedValueOnce({
      password: true,
      passwordForm: true,
      sso: { name: "Keycloak" },
      cliBrowser: true,
    });
    const c = login();
    await settle();
    c.email.value = "dev@dopbase.com";
    c.password.value = "correct-horse-789";
    await c.submit();
    expect(c.formError.value).toContain('Use "Continue with Keycloak" above.');
  });

  it("points to single sign-on in general when no provider is named", async () => {
    vi.mocked(authApi.login).mockRejectedValueOnce(
      new ApiError(403, { PASSWORD_LOGIN_DISABLED: "turned off" }),
    );
    const c = login();
    c.email.value = "dev@dopbase.com";
    c.password.value = "correct-horse-789";
    await c.submit();
    expect(c.formError.value).toBe(
      "Password sign-in is turned off. Use single sign-on.",
    );
  });

  it("says to wait when the server pauses sign-in without saying how long", async () => {
    vi.mocked(authApi.login).mockRejectedValueOnce(
      new ApiError(429, { RATE_LIMITED: "" }),
    );
    const c = login();
    c.email.value = "dev@dopbase.com";
    c.password.value = "pw";
    await c.submit();
    expect(c.formError.value).toBe(
      "Too many tries. Wait a few minutes, then try again.",
    );
  });

  it("has no version until the server answers", () => {
    expect(login().version.value).toBe("");
  });

  it("treats a key event without modifier state as Caps Lock off", () => {
    const c = login();
    c.trackCapsLock({} as KeyboardEvent);
    expect(c.capsLock.value).toBe(false);
  });

  describe("when root hid the password form", () => {
    beforeEach(() => {
      vi.mocked(authApi.fetchAuthMethods).mockResolvedValueOnce({
        password: true,
        passwordForm: false,
        sso: { name: "Acme SSO" },
        cliBrowser: true,
      });
    });

    it("shows the form until the server says so", () => {
      expect(login().showPasswordForm.value).toBe(true);
    });

    it("hides the form", async () => {
      const c = login();
      await c.loadMethods();
      expect(c.showPasswordForm.value).toBe(false);
    });

    it("shows the form again at /login?password", async () => {
      routeQuery.password = "";
      const c = login();
      await c.loadMethods();
      expect(c.showPasswordForm.value).toBe(true);
    });
  });
});
