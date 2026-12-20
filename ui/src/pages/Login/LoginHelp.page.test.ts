/* eslint-disable vue/one-component-per-file */
import { createApp, defineComponent, h, nextTick } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as authApi from "~/services/auth.api";
import { installQueryLayer } from "~/tests/pinia";
import { settle } from "~/tests/people";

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

import Page from "./LoginHelp.page.vue";

// Both tests look for the same line, so a wording change fails the first
// one instead of leaving the second passing on nothing.
const ssoLine = "If you sign in with";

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
  installQueryLayer(app);
  app.mount(host);
  await nextTick();
  return host;
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("LoginHelp page", () => {
  it("names the single sign-on provider when there is one", async () => {
    vi.mocked(authApi.fetchAuthMethods).mockResolvedValueOnce({
      password: true,
      passwordForm: true,
      sso: { name: "Okta" },
      cliBrowser: true,
    });
    const host = await mountPage();
    await settle();
    expect(host.textContent).toContain(`${ssoLine} Okta`);
  });

  it("leaves out the provider line when the server names none", async () => {
    vi.mocked(authApi.fetchAuthMethods).mockRejectedValueOnce(new Error(""));
    const host = await mountPage();
    await settle();
    expect(host.textContent).not.toContain(ssoLine);
  });
});
