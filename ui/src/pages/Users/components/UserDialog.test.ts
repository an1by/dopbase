import { createApp, h, nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installQueryLayer } from "~/tests/pinia";
import * as usersApi from "~/services/users.api";
import type { User } from "~/services/users.api";
import { ApiError } from "~/services/http.client";
import { useAuthStore } from "~/stores/auth.store";
import {
  adminRole,
  maya,
  memberRole,
  roleFixture,
  settle,
  signInAs,
  userFixture,
  viewerRole,
} from "~/tests/people";

vi.mock("~/services/users.api");

import UserDialog from "./UserDialog.vue";

const ROLES = [
  adminRole,
  memberRole,
  viewerRole,
  roleFixture({
    id: "rol_owner",
    name: "Owner",
    assignable: false,
    description: "",
  }),
];

let app: ReturnType<typeof createApp> | null = null;

async function mountDialog(
  props: { editing?: User | null; ssoEnabled?: boolean } = {},
) {
  const onSaved = vi.fn();
  const onClose = vi.fn();
  app = createApp({
    render: () =>
      h(UserDialog, {
        open: true,
        roles: ROLES,
        ssoEnabled: props.ssoEnabled ?? false,
        editing: props.editing ?? null,
        onSaved,
        onClose,
      }),
  });
  installQueryLayer(app);
  const host = document.createElement("div");
  document.body.append(host);
  app.mount(host);
  await nextTick();
  return { onSaved, onClose };
}

function setInput(name: string, value: string): void {
  const input = document.querySelector<HTMLInputElement>(
    `input[name='${name}']`,
  )!;
  input.value = value;
  input.dispatchEvent(new Event("input"));
}

function submit(): HTMLButtonElement {
  return document.querySelector<HTMLButtonElement>(
    "[data-testid='user-dialog-submit']",
  )!;
}

async function pickSso(): Promise<void> {
  Array.from(document.querySelectorAll<HTMLElement>("[role='radio']"))
    .find((radio) => radio.textContent?.trim() === "Single sign-on")!
    .click();
  await nextTick();
}

/** sam@dopbase.com on single sign-on, as a Viewer. */
async function fillSsoViewer(): Promise<void> {
  await pickSso();
  const viewer = document.querySelector<HTMLInputElement>(
    "input[value='rol_viewer']",
  )!;
  viewer.checked = true;
  viewer.dispatchEvent(new Event("change"));
  setInput("email", "sam@dopbase.com");
  await nextTick();
}

beforeEach(() => {
  signInAs(["users.view", "users.manage"]);
  vi.mocked(usersApi.createUser).mockImplementation(async (email) =>
    userFixture({ id: "usr_new", email }),
  );
  vi.mocked(usersApi.updateUser).mockResolvedValue(maya);
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("UserDialog", () => {
  it("says which roles your role can't give", async () => {
    await mountDialog({ ssoEnabled: true });
    expect(document.body.textContent).toContain(
      "Your role can't give this one.",
    );
  });

  it("explains single sign-on once it's picked", async () => {
    await mountDialog({ ssoEnabled: true });
    await pickSso();
    expect(document.body.textContent).toContain(
      "They sign in through your identity provider",
    );
  });

  it("names the new person in the note", async () => {
    await mountDialog({ ssoEnabled: true });
    setInput("email", "sam@dopbase.com");
    await nextTick();
    expect(document.body.textContent).toContain("sam@dopbase.com reaches");
  });

  it("adds a single sign-on account with the picked role", async () => {
    await mountDialog({ ssoEnabled: true });
    await fillSsoViewer();
    submit().click();
    await settle();
    expect(usersApi.createUser).toHaveBeenCalledWith("sam@dopbase.com", "", {
      roleId: "rol_viewer",
    });
  });

  it("hands the new account to the page", async () => {
    const { onSaved } = await mountDialog({ ssoEnabled: true });
    await fillSsoViewer();
    submit().click();
    await settle();
    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({ id: "usr_new", email: "sam@dopbase.com" }),
    );
  });

  it("shows what's wrong before sending anything", async () => {
    await mountDialog();
    submit().click();
    await settle();
    expect(document.body.textContent).toContain("Enter their email.");
    expect(usersApi.createUser).not.toHaveBeenCalled();
  });

  it("shows a failed save and hands nothing to the page", async () => {
    vi.mocked(usersApi.createUser).mockRejectedValue(
      new ApiError(500, { INTERNAL: "Server is down." }),
    );
    const { onSaved } = await mountDialog();
    setInput("email", "new@dopbase.com");
    setInput("password", "correct horse battery");
    await nextTick();
    submit().click();
    await settle();
    expect(document.body.textContent).toContain("Server is down.");
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("names the account being edited in the title", async () => {
    await mountDialog({ editing: maya });
    expect(document.body.textContent).toContain("Edit maya@dopbase.com");
  });

  it("tells you an empty new password keeps the old one", async () => {
    await mountDialog({ editing: maya });
    expect(document.body.textContent).toContain("Leave empty to keep");
  });

  it("warns about a role change once another role is picked", async () => {
    await mountDialog({ editing: maya });
    expect(document.body.textContent).not.toContain("Changing the role signs");

    const viewer = document.querySelector<HTMLInputElement>(
      "input[value='rol_viewer']",
    )!;
    viewer.checked = true;
    viewer.dispatchEvent(new Event("change"));
    await nextTick();
    expect(document.body.textContent).toContain("Changing the role signs");
  });

  it("closes on Cancel", async () => {
    const { onClose } = await mountDialog({ editing: maya });
    Array.from(document.querySelectorAll("button"))
      .find((button) => button.textContent?.trim() === "Cancel")!
      .click();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("only sets a password without RBAC", async () => {
    useAuthStore().session!.features = [];
    await mountDialog({ editing: maya });
    expect(document.body.textContent).toContain(
      "Set a password for maya@dopbase.com",
    );
    expect(document.querySelector("input[name='email']")).toBeNull();
    expect(submit().textContent).toContain("Set password");
  });
});
