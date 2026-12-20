/* eslint-disable vue/one-component-per-file */
import { createApp, defineComponent, h, nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as authApi from "~/services/auth.api";
import { ApiError } from "~/services/http.client";
import { browserSession, browserSessionInfo } from "~/tests/browser-session";
import { installQueryLayer } from "~/tests/pinia";
import { settle } from "~/tests/people";

const state = vi.hoisted(() => ({
  real: false,
  error: null as string | null,
  canRetry: false,
  retry: vi.fn(),
  replace: vi.fn(),
}));

vi.mock("./Launch.controller", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./Launch.controller")>();
  return {
    useLaunchController: () =>
      state.real
        ? actual.useLaunchController()
        : {
            error: ref(state.error),
            canRetry: ref(state.canRetry),
            retry: state.retry,
          },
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

import Page from "./Launch.page.vue";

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

const retryButton = (host: HTMLElement) =>
  host.querySelector<HTMLButtonElement>('[data-testid="launch-retry"]');

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  state.error = null;
  state.canRetry = false;
});

describe("Launch page", () => {
  it("shows a spinner while signing in", async () => {
    state.error = null;
    const host = await mountPage();
    expect(host.querySelector('[data-testid="launch-pending"]')).not.toBeNull();
  });

  it("retries when the link can be tried again", async () => {
    state.error = "The server didn't answer.";
    state.canRetry = true;
    const host = await mountPage();
    retryButton(host)!.click();
    expect(state.retry).toHaveBeenCalledTimes(1);
  });

  it("offers no retry when retrying won't help", async () => {
    state.error = "The passcode was used.";
    state.canRetry = false;
    const host = await mountPage();
    expect(retryButton(host)).toBeNull();
  });
});

describe("Launch page with the real controller", () => {
  beforeEach(() => {
    state.real = true;
    window.history.replaceState(
      null,
      "",
      "/launch#identity=root%40dopbase.com&passcode=GJZG-FLMT",
    );
  });
  afterEach(() => {
    state.real = false;
    window.history.replaceState(null, "", "/");
  });

  it("signs in with the link and opens projects", async () => {
    vi.mocked(authApi.launch).mockResolvedValueOnce(browserSession());
    vi.mocked(authApi.fetchSession).mockResolvedValue(browserSessionInfo());
    await mountPage();
    await settle();

    expect(authApi.launch).toHaveBeenCalledExactlyOnceWith(
      "root@dopbase.com",
      "GJZG-FLMT",
    );
    expect(state.replace).toHaveBeenCalledWith({ name: "projects" });
  });

  it("sends the link again from Try again when the server didn't answer", async () => {
    vi.mocked(authApi.launch)
      .mockRejectedValueOnce(new ApiError(0, { NETWORK_ERROR: "down" }))
      .mockResolvedValueOnce(browserSession());
    vi.mocked(authApi.fetchSession).mockResolvedValue(browserSessionInfo());
    const host = await mountPage();
    await settle();

    retryButton(host)!.click();
    await settle();

    expect(authApi.launch).toHaveBeenCalledTimes(2);
    expect(authApi.launch).toHaveBeenLastCalledWith(
      "root@dopbase.com",
      "GJZG-FLMT",
    );
    expect(state.replace).toHaveBeenCalledWith({ name: "projects" });
  });

  it("offers no retry for a used link", async () => {
    vi.mocked(authApi.launch).mockRejectedValueOnce(
      new ApiError(401, { PASSCODE_INVALID: "used" }),
    );
    const host = await mountPage();
    await settle();

    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "expired or was already used",
    );
    expect(retryButton(host)).toBeNull();
  });
});
