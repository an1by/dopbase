/* eslint-disable vue/one-component-per-file */
import { createApp, defineComponent, h, nextTick } from "vue";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

const route = vi.hoisted(() => ({ query: {} as Record<string, unknown> }));

vi.mock("vue-router", () => ({ useRoute: () => route }));
vi.mock("~/layouts", async () => {
  const { defineComponent: define, h: render } = await import("vue");
  const shell = define({
    setup(_, { slots }) {
      return () => render("div", slots.default?.());
    },
  });
  return { FocusLayout: shell, AuthLayout: shell };
});

import Page from "./SsoConfirmed.page.vue";
import { SSO_REAUTH_CHANNEL } from "~/composable/reauthentication";

let app: ReturnType<typeof createApp> | null = null;

async function mountPage(): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(Page) });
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

function asPopup() {
  vi.useFakeTimers();
  const close = vi.spyOn(window, "close").mockImplementation(() => {});
  Object.defineProperty(window, "opener", { value: {}, configurable: true });
  onTestFinished(() => {
    vi.useRealTimers();
    close.mockRestore();
    Object.defineProperty(window, "opener", {
      value: null,
      configurable: true,
    });
  });
  return close;
}

describe("SsoConfirmed page", () => {
  it("closes a popup window once confirmed", async () => {
    route.query = {};
    const close = asPopup();
    await mountPage();
    vi.advanceTimersByTime(600);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("stays open when the provider refused, even as a popup", async () => {
    route.query = { sso_error: "failed" };
    const close = asPopup();
    await mountPage();
    vi.advanceTimersByTime(600);
    expect(close).not.toHaveBeenCalled();
  });

  it("says why the provider refused", async () => {
    route.query = { sso_error: "failed" };
    const host = await mountPage();
    expect(host.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
      "Single sign-on didn't work. Try again, or sign in with your password.",
    );
  });

  it("broadcasts confirmation to the original tab on success", async () => {
    route.query = {};
    const received = vi.fn();
    const listener = new BroadcastChannel(SSO_REAUTH_CHANNEL);
    listener.onmessage = (event: MessageEvent) => received(event.data);
    onTestFinished(() => listener.close());

    await mountPage();
    await vi.waitFor(() =>
      expect(received).toHaveBeenCalledWith({ ok: true, reason: null }),
    );
  });

  it("broadcasts the refusal reason to the original tab on error", async () => {
    route.query = { sso_error: "identity_mismatch" };
    const received = vi.fn();
    const listener = new BroadcastChannel(SSO_REAUTH_CHANNEL);
    listener.onmessage = (event: MessageEvent) => received(event.data);
    onTestFinished(() => listener.close());

    await mountPage();
    await vi.waitFor(() =>
      expect(received).toHaveBeenCalledWith({
        ok: false,
        reason: "identity_mismatch",
      }),
    );
  });
});
