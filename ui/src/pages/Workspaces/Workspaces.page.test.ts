/* eslint-disable vue/one-component-per-file */
import { createApp, defineComponent, h } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installQueryLayer } from "~/tests/pinia";
import { settle, signInAs } from "~/tests/people";
import * as workspacesApi from "~/services/workspaces.api";
import * as projectsApi from "~/services/projects.api";
import * as tokensApi from "~/services/tokens.api";
import type { Workspace } from "~/services/workspaces.api";
import type { Project } from "~/services/projects.api";
import type { WorkspaceToken } from "~/services/tokens.api";

const runWithReauthMock = vi.fn(
  async (action: () => Promise<unknown>): Promise<unknown> => action(),
);

vi.mock("~/composable/reauthentication", () => ({
  useReauthentication: () => ({ runWithReauth: runWithReauthMock }),
}));
vi.mock("~/services/workspaces.api");
vi.mock("~/services/projects.api");
vi.mock("~/services/tokens.api");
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

import WorkspacesPage from "./Workspaces.page.vue";

const defaultWs: Workspace = {
  id: "wsp_default",
  name: "default",
  rootPath: "/workspace",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

const blipsuWs: Workspace = {
  id: "wsp_blipsu",
  name: "blipsu",
  rootPath: "/srv/blipsu",
  createdAt: "2026-01-02T00:00:00Z",
  updatedAt: "2026-01-02T00:00:00Z",
};

const projectsList: Project[] = [
  {
    id: "prj_1",
    name: "admin",
    workspaceId: "wsp_default",
    workspaceName: "default",
    relativePath: "apps/admin",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  },
  {
    id: "prj_2",
    name: "piarum",
    workspaceId: "wsp_blipsu",
    workspaceName: "blipsu",
    relativePath: ".",
    createdAt: "2026-01-02T00:00:00Z",
    updatedAt: "2026-01-02T00:00:00Z",
  },
];

const defaultToken: WorkspaceToken = {
  id: "wtk_1",
  workspaceId: "wsp_default",
  name: "ci-default",
  createdAt: "2026-01-01T00:00:00Z",
  expiresAt: "2099-01-01T00:00:00Z",
  lastUsedAt: null,
  revokedAt: null,
};

let app: ReturnType<typeof createApp> | null = null;

async function mountPage(): Promise<void> {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(WorkspacesPage) });
  app.component(
    "RouterLink",
    defineComponent({
      props: { to: { type: [Object, String], required: true } },
      setup(_, { slots, attrs }) {
        return () => h("a", { ...attrs, href: "#" }, slots.default?.());
      },
    }),
  );
  installQueryLayer(app);
  signInAs(["projects.create"], { adminId: "usr_root", role: "root" });
  app.mount(host);
  await settle();
}

function byTestId(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
}

function setInput(selector: string, value: string): void {
  const input = document.querySelector<HTMLInputElement>(selector);
  if (!input) throw new Error(`Missing input: ${selector}`);
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function buttonByText(label: string, scope: ParentNode = document): HTMLButtonElement {
  const match = Array.from(scope.querySelectorAll("button")).find(
    (btn) => btn.textContent?.trim() === label,
  );
  if (!match) throw new Error(`Missing button: ${label}`);
  return match;
}

async function openMenu(label: string): Promise<void> {
  const trigger = document.querySelector<HTMLButtonElement>(
    `button[aria-label="${label}"]`,
  );
  if (!trigger) throw new Error(`Missing menu button: ${label}`);
  trigger.click();
  await settle();
}

async function clickMenuItem(label: string): Promise<void> {
  const item = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
    (el) => el.textContent?.trim() === label,
  );
  if (!item) throw new Error(`Missing menu item: ${label}`);
  item.click();
  await settle();
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(workspacesApi.listWorkspaces).mockResolvedValue([defaultWs, blipsuWs]);
  vi.mocked(projectsApi.listProjects).mockResolvedValue(projectsList);
  vi.mocked(tokensApi.listWorkspaceTokens).mockImplementation(async (wsId) =>
    wsId === "wsp_default" ? [defaultToken] : [],
  );
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("Workspaces.page", () => {
  it("renders workspace rows with root paths, counts, and switches selected tokens", async () => {
    await mountPage();

    const rows = document.querySelectorAll('[data-testid="workspace-row"]');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain("default");
    expect(rows[0]!.textContent).toContain("Default");
    expect(rows[0]!.textContent).toContain("/workspace");
    expect(rows[0]!.textContent).toContain("1 project");
    expect(byTestId("workspace-detail")!.textContent).toContain("admin");
    expect(tokensApi.listWorkspaceTokens).toHaveBeenCalledWith("wsp_default");

    rows[1]!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle();

    expect(tokensApi.listWorkspaceTokens).toHaveBeenCalledWith("wsp_blipsu");
    expect(byTestId("workspace-detail")!.textContent).toContain("piarum");
  });

  it("validates and creates a workspace via WorkspaceDialog", async () => {
    const created: Workspace = {
      id: "wsp_new",
      name: "acme",
      rootPath: "/srv/acme",
      createdAt: "2026-01-03T00:00:00Z",
      updatedAt: "2026-01-03T00:00:00Z",
    };
    vi.mocked(workspacesApi.createWorkspace).mockResolvedValue(created);

    await mountPage();
    byTestId("new-workspace")!.click();
    await settle();

    setInput('input[name="workspaceName"]', "Invalid Name");
    setInput('input[name="workspaceRootPath"]', "relative/path");
    byTestId("workspace-dialog-submit")!.click();
    await settle();

    expect(workspacesApi.createWorkspace).not.toHaveBeenCalled();
    expect(byTestId("workspace-dialog")!.textContent).toContain(
      "Use lowercase letters, numbers and single hyphens",
    );
    expect(byTestId("workspace-dialog")!.textContent).toContain(
      "Use an absolute root path",
    );

    setInput('input[name="workspaceName"]', "acme");
    setInput('input[name="workspaceRootPath"]', "/srv/acme");
    byTestId("workspace-dialog-submit")!.click();
    await settle();

    expect(workspacesApi.createWorkspace).toHaveBeenCalledWith({
      name: "acme",
      rootPath: "/srv/acme",
    });
  });

  it("edits a workspace via draft copy without mutating the table row before save", async () => {
    vi.mocked(workspacesApi.updateWorkspace).mockResolvedValue({
      ...blipsuWs,
      name: "blipsu-eu",
      rootPath: "/srv/blipsu-eu",
    });

    await mountPage();
    await openMenu("Actions for blipsu");
    await clickMenuItem("Edit");

    setInput('input[name="workspaceName"]', "blipsu-eu");
    setInput('input[name="workspaceRootPath"]', "/srv/blipsu-eu");
    await settle();

    const rows = document.querySelectorAll('[data-testid="workspace-row"]');
    expect(rows[1]!.textContent).toContain("blipsu");
    expect(rows[1]!.textContent).not.toContain("blipsu-eu");

    byTestId("workspace-dialog-submit")!.click();
    await settle();

    expect(workspacesApi.updateWorkspace).toHaveBeenCalledWith("wsp_blipsu", {
      name: "blipsu-eu",
      rootPath: "/srv/blipsu-eu",
    });
  });

  it("requires confirmation word before deleting a workspace", async () => {
    vi.mocked(workspacesApi.deleteWorkspace).mockResolvedValue(undefined);

    await mountPage();
    await openMenu("Actions for blipsu");
    await clickMenuItem("Delete workspace");

    const confirmBtn = buttonByText("Delete workspace");
    expect(confirmBtn.disabled).toBe(true);

    const confirmInput = document.querySelector<HTMLInputElement>(
      '[role="dialog"] input',
    );
    if (!confirmInput) throw new Error("Missing confirm input");
    confirmInput.value = "blipsu";
    confirmInput.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();

    expect(confirmBtn.disabled).toBe(false);
    confirmBtn.click();
    await settle();

    expect(workspacesApi.deleteWorkspace).toHaveBeenCalledWith("wsp_blipsu");
  });

  it("creates a workspace runner token via reauth and shows one-time dialog", async () => {
    vi.mocked(tokensApi.createWorkspaceToken).mockResolvedValue({
      token: {
        ...defaultToken,
        id: "wtk_2",
        name: "deploy-ci",
      },
      plaintextToken: "dbw_secret_plaintext_123",
    });

    await mountPage();
    byTestId("workspace-token-new")!.click();
    await settle();

    setInput('input[name="workspaceTokenName"]', "deploy-ci");
    byTestId("workspace-token-submit")!.click();
    await settle();

    expect(runWithReauthMock).toHaveBeenCalledTimes(1);
    expect(tokensApi.createWorkspaceToken).toHaveBeenCalledWith("wsp_default", {
      name: "deploy-ci",
      role: "workspace",
      expiresIn: "90d",
    });
    expect(
      (byTestId("one-time-token") as HTMLInputElement | null)?.value,
    ).toBe("dbw_secret_plaintext_123");

    buttonByText("I've stored it").click();
    await settle();
    expect(byTestId("one-time-token")).toBeNull();
  });

  it("revokes a workspace runner token via confirmation dialog and reauth", async () => {
    vi.mocked(tokensApi.revokeToken).mockResolvedValue({});

    await mountPage();
    await openMenu("Actions for ci-default");
    await clickMenuItem("Revoke token");

    const confirmBtn = buttonByText("Revoke token");
    expect(confirmBtn.disabled).toBe(true);

    const confirmInput = document.querySelector<HTMLInputElement>(
      '[role="dialog"] input',
    );
    if (!confirmInput) throw new Error("Missing confirm input");
    confirmInput.value = "ci-default";
    confirmInput.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();

    confirmBtn.click();
    await settle();

    expect(runWithReauthMock).toHaveBeenCalledTimes(1);
    expect(tokensApi.revokeToken).toHaveBeenCalledWith("wtk_1");
  });
});
