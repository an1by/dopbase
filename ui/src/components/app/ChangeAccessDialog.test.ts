import { createApp, h } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installQueryLayer } from "~/tests/pinia";
import * as accessApi from "~/services/access.api";
import { ApiError } from "~/services/http.client";
import type { GrantPrincipal } from "~/utils/level";
import { grantFixture, settle, signInAs } from "~/tests/people";
import ChangeAccessDialog from "./ChangeAccessDialog.vue";

vi.mock("~/services/access.api", async (original) => ({
  ...(await original<typeof accessApi>()),
  setGrant: vi.fn(),
}));

const maya: GrantPrincipal = {
  type: "user",
  id: "usr_maya",
  label: "maya@dopbase.com",
  maxLevel: "project_manager",
};
const backend: GrantPrincipal = {
  type: "group",
  id: "grp_backend",
  label: "Backend",
};

let app: ReturnType<typeof createApp> | null = null;

function mountDialog(
  principal: GrantPrincipal,
  grant: accessApi.Grant,
  onSaved = vi.fn(),
  onClose = vi.fn(),
) {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({
    render: () => h(ChangeAccessDialog, { principal, grant, onSaved, onClose }),
  });
  installQueryLayer(app);
  app.mount(host);
  return { onSaved, onClose };
}

const form = () =>
  document.querySelector<HTMLFormElement>(
    '[data-testid="change-access-dialog"]',
  )!;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

const prodGrant = grantFixture({
  scopeType: "environment",
  scopeId: "env_prod",
  scopeLabel: "payments/prod",
  level: "read",
});

describe("ChangeAccessDialog", () => {
  it.each([
    ["one environment", prodGrant],
    ["whole project", grantFixture()],
  ])("says the grant covers %s", (scope, grant) => {
    signInAs([]);
    mountDialog(maya, grant);

    expect(form().querySelector("p")?.textContent).toContain(scope);
  });

  it("names the highest level the principal's role allows", () => {
    signInAs([]);
    mountDialog(maya, prodGrant);

    const levelHeading = document.querySelector('[role="radiogroup"] p')!;
    expect(levelHeading.querySelector("span")?.textContent).toContain(
      "Project manager",
    );
  });

  it("names no role limit for a group", () => {
    signInAs([]);
    mountDialog(backend, grantFixture());

    const levelHeading = document.querySelector('[role="radiogroup"] p')!;
    expect(levelHeading.querySelector("span")).toBeNull();
  });

  it("saves the level picked for an environment grant", async () => {
    vi.mocked(accessApi.setGrant).mockResolvedValue(grantFixture());
    signInAs([]);
    const { onSaved } = mountDialog(maya, prodGrant);

    const write = document.querySelector<HTMLInputElement>(
      'input[name="grant-level"][value="write"]',
    )!;
    write.dispatchEvent(new Event("change"));
    await settle();
    form().dispatchEvent(new Event("submit"));
    await settle();

    expect(vi.mocked(accessApi.setGrant).mock.calls[0]?.[0]).toMatchObject({
      level: "write",
    });
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it("shows why a grant couldn't change and reports no save", async () => {
    vi.mocked(accessApi.setGrant).mockRejectedValue(
      new ApiError(403, { FORBIDDEN: "You can't." }),
    );
    signInAs([]);
    const { onSaved } = mountDialog(backend, grantFixture());

    form().dispatchEvent(new Event("submit"));
    await settle();
    expect(form().textContent).toContain("You can't.");
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("asks to close on Cancel", () => {
    signInAs([]);
    const { onClose } = mountDialog(backend, grantFixture());

    document
      .querySelector<HTMLButtonElement>(
        '[role="dialog"] footer button:not([type="submit"])',
      )!
      .click();
    expect(onClose).toHaveBeenCalledOnce();
  });
});
