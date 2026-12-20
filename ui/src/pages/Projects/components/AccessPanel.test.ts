import { createApp, h, nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as accessApi from "~/services/access.api";
import { installQueryLayer } from "~/tests/pinia";
import { accessFixture, settle, signInAs } from "~/tests/people";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("vue-router", () => ({
  useRoute: () => ({ params: { projectRef: "payments" } }),
}));
vi.mock("~/services/access.api", async (original) => ({
  ...(await original<typeof accessApi>()),
  fetchProjectAccess: vi.fn(),
  fetchUserAccess: vi.fn(),
  removeGrant: vi.fn(),
}));
vi.mock("~/components/app/ChangeAccessDialog.vue", async () => {
  const { defineComponent: define, h: render } = await import("vue");
  return {
    default: define({
      props: { grant: { type: Object, default: null } },
      emits: ["close", "saved"],
      setup(props, { emit }) {
        return () =>
          render(
            "div",
            {
              "data-testid": "change-access",
              "data-grant": (props.grant as accessApi.Grant | null)?.id ?? "",
            },
            [
              render("button", { onClick: () => emit("close") }, "Stub close"),
              render("button", { onClick: () => emit("saved") }, "Stub saved"),
            ],
          );
      },
    }),
  };
});

import AccessPanel from "./AccessPanel.vue";

const grant = (overrides: Partial<accessApi.Grant>): accessApi.Grant => ({
  id: "grt_1",
  principalType: "user",
  principalId: "usr_member",
  principalLabel: "member@dopbase.com",
  scopeType: "project",
  scopeId: "prj_pay",
  scopeLabel: "payments",
  projectId: "prj_pay",
  level: "read",
  grantedBy: null,
  createdAt: "",
  ...overrides,
});

function projectAccess(
  overrides: Partial<accessApi.ProjectAccess> = {},
): accessApi.ProjectAccess {
  return {
    project: {
      id: "prj_pay",
      name: "payments",
      level: "project_manager",
      createdAt: "",
      updatedAt: "",
    },
    environments: [
      {
        id: "env_prod",
        projectId: "prj_pay",
        projectName: "payments",
        name: "prod",
        protected: true,
        createdAt: "",
        updatedAt: "",
      },
    ],
    grants: [
      grant({ id: "grt_project" }),
      grant({
        id: "grt_env",
        principalType: "group",
        principalLabel: "Backend",
        scopeType: "environment",
        scopeId: "env_prod",
        scopeLabel: "payments/prod",
      }),
    ],
    ...overrides,
  };
}

let app: ReturnType<typeof createApp> | null = null;

async function mountPanel(): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(AccessPanel) });
  installQueryLayer(app);
  app.config.globalProperties.$router = {
    push,
  } as unknown as typeof app.config.globalProperties.$router;
  app.mount(host);
  await settle();
  await settle();
  return host;
}

function button(text: string): HTMLButtonElement {
  return Array.from(document.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === text,
  )!;
}

async function openMenu(label: string, item: string): Promise<void> {
  document
    .querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
    .click();
  await nextTick();
  await nextTick();
  Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
    .find((candidate) => candidate.textContent?.includes(item))!
    .click();
  await settle();
}

beforeEach(() => {
  signInAs([]);
  vi.mocked(accessApi.fetchProjectAccess).mockResolvedValue(projectAccess());
  vi.mocked(accessApi.fetchUserAccess).mockResolvedValue(accessFixture());
  vi.mocked(accessApi.removeGrant).mockResolvedValue();
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("AccessPanel", () => {
  it("lists every grant and marks groups", async () => {
    const host = await mountPanel();

    const rows = host.querySelectorAll('[data-testid="access-row"]');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("Whole project");
    expect(rows[0]?.textContent).not.toContain("group");
    expect(rows[1]?.textContent).toContain("group");
  });

  it("gives access on the shared page, with this project fixed", async () => {
    const host = await mountPanel();

    host
      .querySelector<HTMLButtonElement>('[data-testid="give-access"]')!
      .click();

    expect(push).toHaveBeenCalledWith({
      name: "project-access-give",
      params: { projectRef: "payments" },
    });
  });

  it("opens Change level for the grant picked in its menu", async () => {
    await mountPanel();

    await openMenu("Actions for member@dopbase.com", "Change level");

    expect(
      document
        .querySelector('[data-testid="change-access"]')
        ?.getAttribute("data-grant"),
    ).toBe("grt_project");
  });

  it("lets go of the grant when Change level closes", async () => {
    await mountPanel();
    await openMenu("Actions for member@dopbase.com", "Change level");

    button("Stub close").click();
    await nextTick();

    expect(
      document
        .querySelector('[data-testid="change-access"]')
        ?.getAttribute("data-grant"),
    ).toBe("");
    expect(accessApi.fetchProjectAccess).toHaveBeenCalledTimes(1);
  });

  it("reloads the grants once a level is saved", async () => {
    await mountPanel();
    await openMenu("Actions for member@dopbase.com", "Change level");

    button("Stub saved").click();
    await settle();

    expect(accessApi.fetchProjectAccess).toHaveBeenCalledTimes(2);
  });

  it("removes access after confirming", async () => {
    await mountPanel();

    await openMenu("Actions for Backend", "Remove access");
    expect(document.body.textContent).toContain(
      "Backend loses this access on their next request.",
    );
    Array.from(document.querySelectorAll("button"))
      .filter((candidate) => candidate.textContent?.trim() === "Remove access")
      .at(-1)!
      .click();
    await settle();

    expect(accessApi.removeGrant).toHaveBeenCalledWith("grt_env");
  });

  it("removes nothing when the confirmation is cancelled", async () => {
    await mountPanel();
    await openMenu("Actions for Backend", "Remove access");

    button("Cancel").click();
    await settle();

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(accessApi.removeGrant).not.toHaveBeenCalled();
  });

  it("says when the filter matches nobody", async () => {
    const host = await mountPanel();

    const input = host.querySelector<HTMLInputElement>("input")!;
    input.value = "zzz";
    input.dispatchEvent(new Event("input"));
    await nextTick();

    expect(host.textContent).toContain("Nobody matches “zzz”.");
  });

  it("shows a reader the empty state, with no Give access", async () => {
    vi.mocked(accessApi.fetchProjectAccess).mockResolvedValue(
      projectAccess({
        grants: [],
        project: {
          id: "prj_pay",
          name: "payments",
          level: "read",
          createdAt: "",
          updatedAt: "",
        },
      }),
    );
    const host = await mountPanel();

    expect(host.querySelector('[data-testid="access-grants"]')).toBeNull();
    expect(host.querySelector("h3")).not.toBeNull();
    expect(host.querySelector('[data-testid="give-access"]')).toBeNull();
  });

  it("shows a skeleton while loading", async () => {
    vi.mocked(accessApi.fetchProjectAccess).mockReturnValueOnce(
      new Promise(() => {}),
    );
    const host = await mountPanel();

    expect(host.querySelector('[data-testid="access-skeleton"]')).not.toBe(
      null,
    );
  });

  it("explains a failed load", async () => {
    vi.mocked(accessApi.fetchProjectAccess).mockRejectedValue(new Error(""));
    const host = await mountPanel();

    await vi.waitFor(() =>
      expect(host.textContent).toContain(
        "Could not load who has access to this project.",
      ),
    );
  });
});
