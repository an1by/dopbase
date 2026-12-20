/* eslint-disable vue/one-component-per-file */
import { createApp, defineComponent, h, nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installQueryLayer } from "~/tests/pinia";
import * as usersApi from "~/services/users.api";
import * as rolesApi from "~/services/roles.api";
import * as authApi from "~/services/auth.api";
import type { Capability } from "~/services/access.api";
import { ApiError } from "~/services/http.client";
import { useAuthStore } from "~/stores/auth.store";
import {
  adminRole,
  lead,
  maya,
  memberRole,
  reader,
  root,
  settle,
  signInAs,
  userFixture,
  viewerRole,
} from "~/tests/people";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("vue-router", () => ({
  useRouter: () => ({ push }),
}));
vi.mock("~/services/users.api");
vi.mock("~/services/roles.api", async (original) => ({
  ...(await original<typeof rolesApi>()),
  fetchRoles: vi.fn(),
}));
vi.mock("~/services/auth.api");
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

import UsersPage from "./Users.page.vue";

const ssoUser = userFixture({
  id: "usr_sso",
  email: "sam@dopbase.com",
  hasPassword: false,
  ssoLinked: true,
  lastSignInAt: "2026-11-01T00:00:00Z",
  groups: [{ id: "grp_backend", name: "Backend" }],
});
const disabled = userFixture({
  id: "usr_gone",
  email: "gone@dopbase.com",
  status: "disabled",
});

const MANAGER: Capability[] = ["users.view", "users.manage"];

let app: ReturnType<typeof createApp> | null = null;

async function mountPage(
  capabilities: Capability[] = MANAGER,
  tweak: (
    session: NonNullable<ReturnType<typeof useAuthStore>["session"]>,
  ) => void = () => {},
): Promise<HTMLElement> {
  signInAs(capabilities);
  tweak(useAuthStore().session!);
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(UsersPage) });
  installQueryLayer(app);
  app.config.globalProperties.$router = {
    push,
  } as unknown as typeof app.config.globalProperties.$router;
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

function dialogButton(text: string): HTMLButtonElement | undefined {
  return Array.from(
    document.querySelectorAll<HTMLButtonElement>("[role='dialog'] button"),
  ).find((candidate) => candidate.textContent?.trim() === text);
}

function testId(id: string): HTMLElement | null {
  return document.querySelector(`[data-testid="${id}"]`);
}

function rowEmails(): string[] {
  return Array.from(document.querySelectorAll("[data-testid='user-row'] a"))
    .map((link) => link.querySelector(".font-mono")?.textContent?.trim())
    .filter((email): email is string => Boolean(email));
}

function rowFor(email: string): HTMLElement {
  return Array.from(
    document.querySelectorAll<HTMLElement>("[data-testid='user-row']"),
  ).find((row) => row.textContent?.includes(email))!;
}

async function click(element: HTMLElement | undefined | null): Promise<void> {
  expect(element).toBeTruthy();
  element!.click();
  await settle();
  await nextTick();
}

/** Opens the row menu for `email` and picks `item`. */
async function pick(email: string, item: string): Promise<void> {
  await click(
    document.querySelector<HTMLElement>(
      `button[aria-label="Actions for ${email}"]`,
    ),
  );
  await click(button(item));
}

beforeEach(() => {
  vi.mocked(usersApi.fetchUsers).mockResolvedValue([
    root,
    lead,
    maya,
    reader,
    ssoUser,
    disabled,
  ]);
  vi.mocked(rolesApi.fetchRoles).mockResolvedValue([
    adminRole,
    memberRole,
    viewerRole,
  ]);
  vi.mocked(authApi.fetchAuthMethods).mockResolvedValue({
    password: true,
    passwordForm: true,
    sso: { name: "Okta" },
    cliBrowser: true,
  });
  vi.mocked(usersApi.disableUser).mockResolvedValue(maya);
  vi.mocked(usersApi.enableUser).mockResolvedValue(disabled);
  vi.mocked(usersApi.unlinkUserSso).mockResolvedValue(ssoUser);
  vi.mocked(usersApi.deleteUser).mockResolvedValue();
  vi.mocked(usersApi.createUser).mockResolvedValue(
    userFixture({ id: "usr_new", email: "new@dopbase.com" }),
  );
  vi.mocked(usersApi.updateUser).mockResolvedValue(maya);
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("Users page", () => {
  it("shows a skeleton while the list loads", async () => {
    vi.mocked(usersApi.fetchUsers).mockReturnValue(new Promise(() => {}));
    await mountPage();
    expect(
      document.querySelectorAll("[aria-hidden='true'].animate-pulse").length,
    ).toBeGreaterThan(0);
    expect(testId("users-table")).toBeNull();
  });

  it("says so when the list can't load and tries again", async () => {
    vi.mocked(usersApi.fetchUsers).mockRejectedValue(
      new ApiError(500, { INTERNAL: "Users are down." }),
    );
    const host = await mountPage();
    expect(host.textContent).toContain("Could not load users.");

    await click(button("Try again"));
    expect(usersApi.fetchUsers).toHaveBeenCalledTimes(2);
  });

  it("shows no empty list when the first load fails", async () => {
    vi.mocked(usersApi.fetchUsers).mockRejectedValue(
      new ApiError(500, { INTERNAL: "Users are down." }),
    );
    const host = await mountPage();
    expect(host.textContent).not.toContain("No users match these filters.");
  });

  it("keeps the list under the error when a refresh fails", async () => {
    await mountPage();
    vi.mocked(usersApi.fetchUsers).mockRejectedValue(
      new ApiError(500, { INTERNAL: "Users are down." }),
    );
    await pick("maya@dopbase.com", "Disable account");
    await click(dialogButton("Disable account"));
    await settle();
    expect(document.body.textContent).toContain("Could not load users.");
    expect(document.querySelectorAll("[data-testid='user-row']")).toHaveLength(
      6,
    );
  });

  it("lists every account", async () => {
    const host = await mountPage();
    expect(rowEmails()).toEqual([
      "root@dopbase.com",
      "lead@dopbase.com",
      "maya@dopbase.com",
      "reader@dopbase.com",
      "sam@dopbase.com",
      "gone@dopbase.com",
    ]);
    expect(host.textContent).not.toContain("No users match these filters.");
  });

  it("marks a custom role on its row only", async () => {
    await mountPage();
    expect(rowFor("reader@dopbase.com").textContent).toMatch(/\bcustom\b/);
    expect(rowFor("maya@dopbase.com").textContent).not.toMatch(/\bcustom\b/);
  });

  it("lists the groups someone is in on their row", async () => {
    await mountPage();
    expect(rowFor("sam@dopbase.com").textContent).toContain("Backend");
    expect(rowFor("maya@dopbase.com").textContent).not.toContain("Backend");
  });

  it("tags your own row", async () => {
    await mountPage();
    expect(rowFor("lead@dopbase.com").textContent).toMatch(/\byou\b/);
    expect(rowFor("maya@dopbase.com").textContent).not.toMatch(/\byou\b/);
  });

  it("says when no one matches the filter", async () => {
    const host = await mountPage();
    const search = document.querySelector<HTMLInputElement>(
      "input[placeholder='Filter by email']",
    )!;
    search.value = "nobody";
    search.dispatchEvent(new Event("input"));
    await settle();
    expect(host.textContent).toContain("No users match these filters.");
  });

  it("filters by role", async () => {
    await mountPage();
    await click(
      document.querySelector<HTMLElement>(
        "button[aria-label='Filter by Role']",
      ),
    );
    await click(button("Viewer"));
    expect(rowEmails()).toEqual(["reader@dopbase.com"]);
  });

  it("filters by status", async () => {
    await mountPage();
    await click(
      document.querySelector<HTMLElement>(
        "button[aria-label='Filter by Status']",
      ),
    );
    await click(button("Disabled"));
    expect(rowEmails()).toEqual(["gone@dopbase.com"]);
  });

  it("adds a user and opens their access", async () => {
    await mountPage();
    await click(testId("add-user"));
    expect(testId("user-dialog")).not.toBeNull();

    const email = document.querySelector<HTMLInputElement>(
      "input[name='email']",
    )!;
    email.value = "new@dopbase.com";
    email.dispatchEvent(new Event("input"));
    const password = document.querySelector<HTMLInputElement>(
      "input[name='password']",
    )!;
    password.value = "a-long-enough-password";
    password.dispatchEvent(new Event("input"));
    await settle();
    await click(testId("user-dialog-submit"));
    expect(usersApi.createUser).toHaveBeenCalledWith(
      "new@dopbase.com",
      "a-long-enough-password",
      { roleId: "rol_member" },
    );
    expect(push).toHaveBeenCalledWith({
      name: "user-access",
      params: { userId: "usr_new" },
    });
  });

  it("closes the add dialog without saving", async () => {
    await mountPage();
    await click(testId("add-user"));
    await click(dialogButton("Cancel"));
    expect(testId("user-dialog")).toBeNull();
  });

  it("edits a user from the row menu", async () => {
    await mountPage();
    await pick("maya@dopbase.com", "Edit role and email");
    const email = document.querySelector<HTMLInputElement>(
      "input[name='email']",
    )!;
    email.value = "maya.k@dopbase.com";
    email.dispatchEvent(new Event("input"));
    await settle();
    await click(testId("user-dialog-submit"));
    expect(usersApi.updateUser).toHaveBeenCalledWith("usr_maya", {
      email: "maya.k@dopbase.com",
    });
  });

  it("opens a user's access from the row menu", async () => {
    await mountPage();
    await pick("maya@dopbase.com", "Access");
    expect(push).toHaveBeenCalledWith({
      name: "user-access",
      params: { userId: "usr_maya" },
    });
  });

  it("disables an account from the row menu", async () => {
    await mountPage();
    await pick("maya@dopbase.com", "Disable account");
    await click(dialogButton("Disable account"));
    expect(usersApi.disableUser).toHaveBeenCalledWith("usr_maya");
  });

  it("leaves single sign-on linked when the unlink is cancelled", async () => {
    await mountPage();
    await pick("sam@dopbase.com", "Unlink single sign-on");
    await click(dialogButton("Cancel"));
    expect(usersApi.unlinkUserSso).not.toHaveBeenCalled();
    expect(document.querySelector("[role='dialog']")).toBeNull();
  });

  it("turns a disabled account back on from the row menu", async () => {
    await mountPage();
    await pick("gone@dopbase.com", "Turn account back on");
    await click(dialogButton("Turn back on"));
    expect(usersApi.enableUser).toHaveBeenCalledWith("usr_gone");
  });

  it("asks before deleting from the row menu", async () => {
    await mountPage();
    await pick("gone@dopbase.com", "Delete user");
    expect(document.body.textContent).toContain("Delete gone@dopbase.com?");
    expect(usersApi.deleteUser).not.toHaveBeenCalled();
  });

  it("offers only a new password without RBAC", async () => {
    await mountPage(MANAGER, (session) => {
      session.features = [];
    });
    expect(testId("add-user")).toBeNull();
    await pick("maya@dopbase.com", "Set password");
    expect(document.body.textContent).toContain(
      "Set a password for maya@dopbase.com",
    );
  });

  it("shows how much of the user limit is used", async () => {
    await mountPage(MANAGER, (session) => {
      session.maxUsers = 5;
    });
    expect(testId("user-limit")?.textContent).toMatch(/4 of 5\s+active users/);
  });

  it("warns once the user limit is full", async () => {
    await mountPage(MANAGER, (session) => {
      session.maxUsers = 4;
    });
    expect(testId("user-limit-full")?.textContent).toMatch(
      /up to 4 active\s+users/,
    );
  });

  it("blocks adding once the user limit is full", async () => {
    await mountPage(MANAGER, (session) => {
      session.maxUsers = 4;
    });
    expect((testId("add-user") as HTMLButtonElement).disabled).toBe(true);
  });

  it("names a limit of one user", async () => {
    vi.mocked(usersApi.fetchUsers).mockResolvedValue([root]);
    await mountPage(MANAGER, (session) => {
      session.maxUsers = 1;
    });
    expect(testId("user-limit")?.textContent).toMatch(/active user(?!s)/);
    expect(testId("user-limit-full")).toBeNull();
  });

  it("hides the actions from someone who only views", async () => {
    await mountPage(["users.view"]);
    expect(testId("add-user")).toBeNull();
    expect(
      document.querySelector("button[aria-label^='Actions for']"),
    ).toBeNull();
  });
});
