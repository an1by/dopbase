/* eslint-disable vue/one-component-per-file */
import { createApp, defineComponent, h, nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as authApi from "~/services/auth.api";
import { ApiError } from "~/services/http.client";
import { installQueryLayer } from "~/tests/pinia";
import { browserSession } from "~/tests/browser-session";
import { settle } from "~/tests/people";

const { controller, route, state } = await vi.hoisted(async () => {
  const { reactive, ref } = await import("vue");
  return {
    state: { real: false, push: vi.fn() },
    route: reactive({ query: {} as Record<string, string> }),
    controller: {
      email: ref(""),
      password: ref(""),
      fieldErrors: ref<{ email?: string; password?: string }>({}),
      formError: ref<string | null>(null),
      submitting: ref(false),
      submit: vi.fn(),
      ssoName: ref<string | null>(null),
      methodsLoaded: ref(true),
      showPasswordForm: ref(true),
      ssoHref: ref("/api/v1/auth/sso/start"),
      ssoError: ref<string | null>(null),
      loadMethods: vi.fn(),
      host: "vault.acme.com",
      version: ref("9.9.9"),
      capsLock: ref(false),
      trackCapsLock: vi.fn(),
    },
  };
});

vi.mock("./Login.controller", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./Login.controller")>();
  return {
    useLoginController: () =>
      state.real ? actual.useLoginController() : controller,
  };
});
vi.mock("vue-router", () => ({
  useRoute: () => route,
  useRouter: () => ({ push: state.push }),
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

import LoginPage from "./Login.page.vue";

let app: ReturnType<typeof createApp> | null = null;

function mount(): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(LoginPage) });
  installQueryLayer(app);
  app.component(
    "RouterLink",
    defineComponent({
      props: { to: { type: [String, Object], required: true } },
      setup(props, { slots }) {
        return () =>
          h("a", { "data-to": JSON.stringify(props.to) }, slots.default?.());
      },
    }),
  );
  app.mount(host);
  return host;
}

const byId = (host: HTMLElement, id: string) =>
  host.querySelector<HTMLElement>(`[data-testid="${id}"]`);

function type(host: HTMLElement, name: string, value: string): void {
  const input = host.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  input.value = value;
  input.dispatchEvent(new Event("input"));
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  route.query = {};
  controller.ssoName.value = null;
  controller.methodsLoaded.value = true;
  controller.showPasswordForm.value = true;
  controller.formError.value = null;
  controller.ssoError.value = null;
  controller.capsLock.value = false;
  controller.loadMethods.mockClear();
  controller.submit.mockClear();
});

describe("Login page", () => {
  it("asks the server for its sign-in options when it opens", () => {
    mount();
    expect(controller.loadMethods).toHaveBeenCalledTimes(1);
  });

  it("shows the server's version in the footer", () => {
    const host = mount();
    expect(byId(host, "auth-version")?.textContent).toContain("9.9.9");
  });

  it("submits the form through the controller", async () => {
    const host = mount();
    const form = byId(host, "login-form")!;
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    await nextTick();
    expect(controller.submit).toHaveBeenCalledTimes(1);
  });

  it("waits for the sign-in options before showing a form", () => {
    controller.methodsLoaded.value = false;
    const host = mount();
    expect(byId(host, "login-loading")).not.toBeNull();
    expect(byId(host, "login-form")).toBeNull();
  });

  it("offers single sign-on above the form when the server has it", () => {
    controller.ssoName.value = "Okta";
    const host = mount();

    expect(byId(host, "sso-login")?.textContent).toContain(
      "Continue with Okta",
    );
    expect(byId(host, "login-form")).not.toBeNull();
  });

  it("offers only single sign-on when passwords are off", () => {
    controller.ssoName.value = "Okta";
    controller.showPasswordForm.value = false;
    const host = mount();

    expect(byId(host, "sso-only")?.textContent).toContain(
      "vault.acme.com uses Okta sign-in",
    );
    expect(byId(host, "login-form")).toBeNull();
  });

  it("shows why the sign-in failed", () => {
    controller.formError.value = "Email or password is wrong.";
    const host = mount();
    expect(byId(host, "login-error")?.textContent).toContain(
      "Email or password is wrong.",
    );
  });

  it("shows why single sign-on failed", () => {
    controller.ssoError.value = "Single sign-on failed.";
    const host = mount();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Single sign-on failed.",
    );
  });

  it("warns while Caps Lock is on", () => {
    controller.capsLock.value = true;
    const host = mount();
    expect(byId(host, "caps-lock")).not.toBeNull();
  });

  it.each([
    ["password-changed", "Your password was changed."],
    ["backup-restored", "Backup restored."],
    ["backup-upgraded", "Your Dopbase 0.1.x backup was upgraded"],
    ["cli-approve", "Sign in to approve the request from your terminal."],
  ])("explains why it opened after %s", (notice, text) => {
    route.query = { notice };
    const host = mount();
    expect(host.textContent).toContain(text);
  });

  it("says nothing extra for an unknown notice", () => {
    route.query = { notice: "something-else" };
    const host = mount();
    expect(
      host.querySelector('[role="note"], [role="status"], [role="alert"]'),
    ).toBeNull();
  });

  it("keeps what is typed", async () => {
    const host = mount();
    type(host, "email", "root@dopbase.com");
    type(host, "password", "secret");
    await nextTick();

    expect(controller.email.value).toBe("root@dopbase.com");
    expect(controller.password.value).toBe("secret");
  });

  it("clears Caps Lock when the password field loses focus", async () => {
    controller.capsLock.value = true;
    const host = mount();
    host
      .querySelector('input[name="password"]')!
      .dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    await nextTick();

    expect(controller.capsLock.value).toBe(false);
  });
});

describe("Login page with the real controller", () => {
  beforeEach(() => {
    state.real = true;
  });
  afterEach(() => {
    state.real = false;
  });

  async function signIn(email: string, password: string): Promise<HTMLElement> {
    const host = mount();
    await settle();
    type(host, "email", email);
    type(host, "password", password);
    byId(host, "login-form")!.dispatchEvent(
      new Event("submit", { cancelable: true }),
    );
    await settle();
    return host;
  }

  it("signs in with what was typed and opens projects", async () => {
    vi.mocked(authApi.login).mockResolvedValueOnce(browserSession());
    await signIn("Root@Dopbase.com", "correct-horse-789");

    expect(authApi.login).toHaveBeenCalledExactlyOnceWith({
      email: "root@dopbase.com",
      password: "correct-horse-789",
      sessionKind: "browser",
    });
    expect(state.push).toHaveBeenCalledWith({ name: "projects" });
  });

  it("shows the server's reason a sign-in failed", async () => {
    vi.mocked(authApi.login).mockRejectedValueOnce(
      new ApiError(401, {
        AUTHENTICATION_INVALID: "Email or password is wrong. 2 more tries.",
      }),
    );
    const host = await signIn("root@dopbase.com", "wrong");

    expect(byId(host, "login-error")?.textContent?.trim()).toBe(
      "Email or password is wrong. 2 more tries.",
    );
    expect(state.push).not.toHaveBeenCalled();
  });
});
