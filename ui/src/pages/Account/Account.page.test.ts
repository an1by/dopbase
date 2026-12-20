/* eslint-disable vue/one-component-per-file */
import { createApp, defineComponent, h } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as accessApi from "~/services/access.api";
import * as authApi from "~/services/auth.api";
import * as tokensApi from "~/services/personal-tokens.api";
import * as projectsApi from "~/services/projects.api";
import * as environmentsApi from "~/services/environments.api";
import { useAuthStore } from "~/stores/auth.store";
import { installQueryLayer } from "~/tests/pinia";
import { accessFixture, settle, signInAs, tokenFixture } from "~/tests/people";

const { route, push, replace } = await vi.hoisted(async () => {
  const { reactive } = await import("vue");
  return {
    route: reactive({ name: "account" as string, query: {} }),
    push: vi.fn(),
    replace: vi.fn(),
  };
});

vi.mock("vue-router", () => ({
  useRoute: () => route,
  useRouter: () => ({ push, replace }),
}));
vi.mock("~/services/auth.api");
vi.mock("~/services/access.api", async (original) => ({
  ...(await original<typeof accessApi>()),
  fetchUserAccess: vi.fn(),
}));
vi.mock("~/services/personal-tokens.api");
vi.mock("~/services/projects.api");
vi.mock("~/services/environments.api");
vi.mock("~/services/roles.api");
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

import AccountPage from "./Account.page.vue";

const linked: authApi.SsoIdentity = {
  available: true,
  providerName: "Acme SSO",
  linked: true,
  emailAtLink: "maya@acme.test",
  linkedAt: "2026-10-01T00:00:00Z",
};

let app: ReturnType<typeof createApp> | null = null;

async function mountPage(): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(AccountPage) });
  installQueryLayer(app);
  app.config.globalProperties.$router = { push } as never;
  app.component(
    "RouterLink",
    defineComponent({
      props: { to: { type: [Object, String], required: true } },
      setup(_, { slots, attrs }) {
        return () => h("a", { ...attrs, href: "#" }, slots.default?.());
      },
    }),
  );
  app.mount(host);
  await settle();
  await settle();
  return host;
}

function button(text: string): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === text,
  );
}

function type(name: string, value: string): void {
  const input = document.querySelector<HTMLInputElement>(
    `input[name="${name}"]`,
  )!;
  input.value = value;
  input.dispatchEvent(new Event("input"));
}

function openPassword(): void {
  document
    .querySelector<HTMLButtonElement>('[data-testid="open-password"]')!
    .click();
}

/** The dialog's submit, which shares its label with the button that opens it. */
function lastButton(text: string): HTMLButtonElement {
  const matches = Array.from(document.querySelectorAll("button")).filter(
    (candidate) => candidate.textContent?.trim() === text,
  );
  return matches[matches.length - 1]!;
}

/** maya, a Member with personal tokens. */
function signInAsMaya(
  extra: Partial<NonNullable<ReturnType<typeof useAuthStore>["session"]>> = {},
) {
  signInAs(["tokens.personal", "users.view"], {
    adminId: "usr_maya",
    role: "member",
  });
  Object.assign(useAuthStore().session!, {
    roleName: "Member",
    tokenScope: "data",
    lastLoginAt: "2026-10-01T00:00:00Z",
    hasPassword: true,
    ...extra,
  });
}

beforeEach(() => {
  route.name = "account";
  vi.mocked(accessApi.fetchUserAccess).mockResolvedValue(
    accessFixture({
      groups: [
        { id: "grp_backend", name: "Backend" },
        { id: "grp_ops", name: "Ops" },
      ],
    }),
  );
  vi.mocked(authApi.fetchSsoIdentity).mockResolvedValue(linked);
  vi.mocked(tokensApi.listPersonalTokens).mockResolvedValue([tokenFixture()]);
  vi.mocked(projectsApi.listProjects).mockResolvedValue([]);
  vi.mocked(environmentsApi.listEnvironments).mockResolvedValue([]);
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("Account page", () => {
  it("shows who you are and the groups you belong to", async () => {
    signInAsMaya();
    const host = await mountPage();

    const profile = host.querySelector('[data-testid="account-profile"]')!;
    expect(profile.textContent).toContain("usr_maya@dopbase.com");
    expect(profile.textContent).toContain("Backend");
  });

  it("names the email the sign-on was linked as", async () => {
    signInAsMaya();
    const host = await mountPage();

    const card = host.querySelector('[data-testid="sso-link-card"]')!;
    expect(card.textContent).toContain("as maya@acme.test");
  });

  it("unlinks the sign-on and says so", async () => {
    signInAsMaya();
    vi.mocked(authApi.unlinkSso).mockResolvedValue();
    vi.mocked(authApi.fetchSsoIdentity)
      .mockResolvedValueOnce(linked)
      .mockResolvedValue({
        ...linked,
        linked: false,
        emailAtLink: null,
        linkedAt: null,
      });
    const host = await mountPage();

    host
      .querySelector<HTMLButtonElement>('[data-testid="sso-unlink"]')!
      .click();
    await settle();
    await settle();

    const card = host.querySelector('[data-testid="sso-link-card"]')!;
    expect(card.textContent).toMatch(/is unlinked/);
    expect(host.querySelector('[data-testid="sso-unlink"]')).toBeNull();
  });

  /** maya, signed in with single sign-on only, so she has no password yet. */
  function signInWithoutPassword(): void {
    signInAs(["tokens.personal"], { adminId: "usr_maya", role: "member" });
    Object.assign(useAuthStore().session!, { hasPassword: false });
  }

  it("shows group names without links to someone who can't open groups", async () => {
    signInAs(["tokens.personal"], { adminId: "usr_maya", role: "member" });
    const host = await mountPage();

    const profile = host.querySelector('[data-testid="account-profile"]')!;
    expect(profile.textContent).toContain("Backend");
    expect(profile.querySelector("a")).toBeNull();
  });

  it("offers to set a password to an account that has none", async () => {
    signInWithoutPassword();
    const host = await mountPage();

    expect(
      host.querySelector('[data-testid="open-password"]')?.textContent?.trim(),
    ).toBe("Set a password");
  });

  it("says why linking the sign-on couldn't start", async () => {
    signInWithoutPassword();
    vi.mocked(authApi.fetchSsoIdentity).mockResolvedValue({
      ...linked,
      linked: false,
      emailAtLink: null,
      linkedAt: null,
    });
    vi.mocked(authApi.startSsoLink).mockRejectedValue(new Error("down"));
    const host = await mountPage();

    button("Link Acme SSO")!.click();
    await settle();

    const card = host.querySelector('[data-testid="sso-link-card"]')!;
    expect(card.textContent).toContain("Could not start linking");
  });

  it("asks for no current password when setting a first one", async () => {
    signInWithoutPassword();
    await mountPage();

    openPassword();
    await settle();

    expect(document.querySelector('input[name="newPassword"]')).toBeInstanceOf(
      HTMLInputElement,
    );
    expect(document.querySelector('input[name="currentPassword"]')).toBeNull();
    expect(lastButton("Set password")).toBeInstanceOf(HTMLButtonElement);
  });

  it("says None for an account in no groups", async () => {
    signInAs([], { adminId: "usr_root", role: "root" });
    vi.mocked(accessApi.fetchUserAccess).mockResolvedValue(
      accessFixture({ groups: [] }),
    );
    const host = await mountPage();

    const profile = host.querySelector('[data-testid="account-profile"]')!;
    expect(profile.textContent).toContain("None");
  });

  it("points root at AI agents", async () => {
    signInAs([], { adminId: "usr_root", role: "root" });
    const host = await mountPage();

    const note = host.querySelector('[data-testid="account-agent-note"]');
    expect(note).toBeInstanceOf(HTMLElement);
    note!.querySelector("button")!.click();
    expect(push).toHaveBeenCalledWith({ name: "agents" });
  });

  it("asks for the current password before changing it", async () => {
    signInAsMaya();
    await mountPage();

    openPassword();
    await settle();
    lastButton("Change password").click();
    await settle();

    expect(document.body.textContent).toContain("Enter your current password.");
    expect(authApi.changePassword).not.toHaveBeenCalled();
  });

  it("changes the password with what you typed, then signs you in again", async () => {
    signInAsMaya();
    vi.mocked(authApi.changePassword).mockResolvedValue();
    await mountPage();
    openPassword();
    await settle();

    type("currentPassword", "old-password-123");
    type("newPassword", "brand-new-password");
    type("confirmPassword", "brand-new-password");
    lastButton("Change password").click();
    await settle();

    expect(authApi.changePassword).toHaveBeenCalledWith(
      "old-password-123",
      "brand-new-password",
    );
    expect(push).toHaveBeenCalledWith({
      name: "login",
      query: { notice: "password-changed" },
    });
  });

  it("closes the password dialog on Cancel", async () => {
    signInAsMaya();
    await mountPage();
    document
      .querySelector<HTMLButtonElement>('[data-testid="open-password"]')!
      .click();
    await settle();

    button("Cancel")!.click();
    await settle();
    expect(
      document.querySelector('[data-testid="change-password-form"]'),
    ).toBeNull();
  });

  it("shows the tokens tab", async () => {
    signInAsMaya();
    route.name = "account-tokens";
    const host = await mountPage();

    expect(
      host.querySelector('[data-testid="personal-tokens-card"]'),
    ).not.toBeNull();
    expect(host.querySelector('[data-testid="account-profile"]')).toBeNull();
  });
});
