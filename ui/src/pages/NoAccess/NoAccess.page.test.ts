/* eslint-disable vue/one-component-per-file */
import { createApp, defineComponent, h, nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore, type AdminSession } from "~/stores/auth.store";
import { FEATURES_DOCS_URL } from "~/utils/docs";

const state = await vi.hoisted(async () => {
  const { reactive } = await import("vue");
  return {
    real: false,
    route: reactive({ path: "/" }),
    description: "",
    docsUrl: null as string | null,
  };
});

vi.mock("./NoAccess.controller", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./NoAccess.controller")>();
  return {
    useNoAccessController: () =>
      state.real
        ? actual.useNoAccessController()
        : {
            title: ref("Single sign-on is turned off"),
            description: ref(state.description),
            docsUrl: ref(state.docsUrl),
          },
  };
});
vi.mock("vue-router", () => ({
  useRoute: () => state.route,
  useRouter: () => ({
    resolve: (path: string) => ({ name: path.slice(1) }),
  }),
}));
vi.mock("~/layouts", async () => {
  const { defineComponent: define, h: render } = await import("vue");
  return {
    DashboardLayout: define({
      setup(_, { slots }) {
        return () => render("div", slots.default?.());
      },
    }),
  };
});

import NoAccessPage from "./NoAccess.page.vue";

let app: ReturnType<typeof createApp> | null = null;

async function mountPage(): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(NoAccessPage) });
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

const shownText = (host: HTMLElement) =>
  host
    .querySelector('[data-testid="no-access"]')
    ?.textContent?.replace(/\s+/g, " ");

const docsLink = (host: HTMLElement) =>
  host.querySelector<HTMLAnchorElement>('[data-testid="no-access-docs"]');

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("NoAccess page", () => {
  describe("when the server has the feature off", () => {
    beforeEach(() => {
      state.description =
        "Your server administrator can enable it by following the";
      state.docsUrl = "https://docs.dopbase.com/features";
    });

    it("opens the docs in a new tab", async () => {
      const link = docsLink(await mountPage());
      expect(link?.href).toBe("https://docs.dopbase.com/features");
      expect(link?.target).toBe("_blank");
      expect(link?.rel).toBe("noopener");
    });

    it("ends the description with the docs link", async () => {
      const host = await mountPage();
      expect(shownText(host)).toContain(
        "Your server administrator can enable it by following the docs.",
      );
    });
  });

  it("shows the plain description when the role is what's missing", async () => {
    state.description =
      "Your role doesn't include this page. Ask root if you need it.";
    state.docsUrl = null;

    const host = await mountPage();

    expect(docsLink(host)).toBeNull();
    expect(host.textContent).toContain(
      "Your role doesn't include this page. Ask root if you need it.",
    );
  });
});

describe("NoAccess page with the real controller", () => {
  beforeEach(() => {
    state.real = true;
  });
  afterEach(() => {
    state.real = false;
  });

  function signIn(session: Partial<AdminSession>): void {
    useAuthStore().session = {
      adminId: "usr_1",
      email: "ana@dopbase.com",
      sessionKind: "browser",
      recentAuthentication: false,
      role: "member",
      ...session,
    };
  }

  it("links the docs for a page whose feature is off", async () => {
    state.route.path = "/sso";
    signIn({ role: "root", features: [] });
    const host = await mountPage();

    expect(shownText(host)).toContain("Single sign-on is turned off");
    expect(docsLink(host)?.href).toBe(FEATURES_DOCS_URL);
  });

  it("names the capability the viewer's role lacks", async () => {
    state.route.path = "/backups";
    signIn({ role: "member", roleName: "Member" });
    const host = await mountPage();

    expect(shownText(host)).toContain(
      "Backups needs the instance.backup capability, which your role (Member) doesn't have.",
    );
    expect(docsLink(host)).toBeNull();
  });
});
