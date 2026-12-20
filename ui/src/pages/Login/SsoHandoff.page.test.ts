/* eslint-disable vue/one-component-per-file */
import { createApp, defineComponent, h, nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as authApi from "~/services/auth.api";
import { ApiError } from "~/services/http.client";
import { browserSession } from "~/tests/browser-session";
import { installQueryLayer } from "~/tests/pinia";
import { settle } from "~/tests/people";

const state = vi.hoisted(() => ({
  real: false,
  error: null as string | null,
  replace: vi.fn(),
}));

vi.mock("./SsoHandoff.controller", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./SsoHandoff.controller")>();
  return {
    useSsoHandoffController: () =>
      state.real
        ? actual.useSsoHandoffController()
        : { error: ref(state.error), complete: vi.fn() },
  };
});
vi.mock("vue-router", () => ({
  useRouter: () => ({ replace: state.replace }),
}));
vi.mock("~/services/auth.api");
vi.mock("~/layouts", async () => {
  const { defineComponent: define, h: render } = await import("vue");
  const shell = define({
    setup(_, { slots }) {
      return () => render("div", slots.default?.());
    },
  });
  return { FocusLayout: shell, AuthLayout: shell };
});

import Page from "./SsoHandoff.page.vue";

let app: ReturnType<typeof createApp> | null = null;

async function mountPage(): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(Page) });
  installQueryLayer(app);
  app.component(
    "RouterLink",
    defineComponent({
      setup(_, { slots }) {
        return () => h("a", { href: "#" }, slots.default?.());
      },
    }),
  );

  app.mount(host);
  await nextTick();
  return host;
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("SsoHandoff page", () => {
  it("shows a spinner while finishing sign-in", async () => {
    state.error = null;
    const host = await mountPage();
    expect(
      host.querySelector('[data-testid="sso-handoff-pending"]'),
    ).not.toBeNull();
  });

  it("swaps the spinner for the reason a sign-in failed", async () => {
    state.error = "The provider said no.";
    const host = await mountPage();
    expect(
      host.querySelector('[data-testid="sso-handoff-pending"]'),
    ).toBeNull();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "The provider said no.",
    );
  });
});

describe("SsoHandoff page with the real controller", () => {
  beforeEach(() => {
    state.real = true;
  });
  afterEach(() => {
    state.real = false;
    window.history.replaceState(null, "", "/");
  });

  it("finishes the sign-in and goes where it started", async () => {
    window.history.replaceState(null, "", "/login/sso#code=ssoh_abc");
    vi.mocked(authApi.exchangeSso).mockResolvedValueOnce({
      session: browserSession(),
      redirectTo: "/projects/p/api",
    });
    await mountPage();
    await settle();

    expect(authApi.exchangeSso).toHaveBeenCalledWith("ssoh_abc");
    expect(state.replace).toHaveBeenCalledWith("/projects/p/api");
  });

  it("says why when the code was already used", async () => {
    window.history.replaceState(null, "", "/login/sso#code=ssoh_old");
    vi.mocked(authApi.exchangeSso).mockRejectedValueOnce(
      new ApiError(401, { SSO_HANDOFF_INVALID: "expired" }),
    );
    const host = await mountPage();
    await settle();

    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "expired",
    );
    expect(state.replace).not.toHaveBeenCalled();
  });
});
