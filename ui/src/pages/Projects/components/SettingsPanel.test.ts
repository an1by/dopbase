/* eslint-disable vue/one-component-per-file */
import { createApp, nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as secretsApi from "~/services/secrets.api";
import * as tokensApi from "~/services/tokens.api";
import * as accessApi from "~/services/access.api";
import * as environmentsApi from "~/services/environments.api";
import * as projectsApi from "~/services/projects.api";
import type { Environment, Project } from "~/services";
import { installQueryLayer } from "~/tests/pinia";
import { settle } from "~/tests/people";
import SettingsPanel from "./SettingsPanel.vue";

vi.mock("vue-router", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("~/services/projects.api");
vi.mock("~/services/environments.api");
vi.mock("~/services/secrets.api");
vi.mock("~/services/tokens.api");
vi.mock("~/services/access.api", async (original) => ({
  ...(await original<typeof accessApi>()),
  fetchProjectAccess: vi.fn(),
}));

const payments: Project = {
  id: "prj_1",
  name: "payments",
  level: "project_manager",
  createdAt: "",
  updatedAt: "",
};

function environment(
  id: string,
  name: string,
  extra: Partial<Environment> = {},
): Environment {
  return {
    id,
    projectId: "prj_1",
    projectName: "payments",
    name,
    level: "manage",
    createdAt: "",
    updatedAt: "",
    ...extra,
  };
}

let app: ReturnType<typeof createApp> | null = null;

beforeEach(() => {
  vi.mocked(secretsApi.listSecrets).mockResolvedValue([]);
  vi.mocked(tokensApi.listTokens).mockResolvedValue([]);
  vi.mocked(accessApi.fetchProjectAccess).mockResolvedValue({
    grants: [],
  } as unknown as Awaited<ReturnType<typeof accessApi.fetchProjectAccess>>);
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("SettingsPanel", () => {
  it("shows each environment's ID in its row", () => {
    const host = document.createElement("div");
    document.body.append(host);
    app = createApp(SettingsPanel, {
      project: payments,
      environments: [environment("env_1", "dev"), environment("env_2", "prod")],
    });
    app.mount(host);

    const rows = host.querySelectorAll('[data-testid="settings-environment"]');
    expect(
      Array.from(rows, (row) =>
        row
          .querySelector('[data-testid="environment-id"]')
          ?.textContent?.trim(),
      ),
    ).toEqual(["env_1", "env_2"]);
  });
});

function mountPanel(environments: Environment[]): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp(SettingsPanel, { project: payments, environments });
  installQueryLayer(app);
  app.mount(host);
  return host;
}

function button(text: string): HTMLButtonElement {
  return Array.from(document.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === text,
  )!;
}

async function choose(label: string, item: string): Promise<void> {
  document
    .querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
    .click();
  await nextTick();
  await nextTick();
  Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
    .find((candidate) => candidate.textContent?.trim() === item)!
    .click();
  await settle();
}

describe("SettingsPanel actions", () => {
  function dialog(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[role="dialog"]');
  }

  it("says when there are no environments", () => {
    const host = mountPanel([]);

    expect(host.textContent).toContain("No environments yet.");
  });

  it("opens the new environment dialog for this project", async () => {
    const host = mountPanel([]);

    host
      .querySelector<HTMLButtonElement>(
        '[data-testid="settings-new-environment"]',
      )!
      .click();
    await nextTick();

    expect(dialog()?.getAttribute("aria-label")).toBe(
      "New environment in payments",
    );
  });

  it("closes the new environment dialog from Cancel", async () => {
    const host = mountPanel([]);
    host
      .querySelector<HTMLButtonElement>(
        '[data-testid="settings-new-environment"]',
      )!
      .click();
    await nextTick();

    button("Cancel").click();
    await nextTick();

    expect(dialog()).toBeNull();
  });

  it("offers no actions on an environment the viewer can't manage", async () => {
    mountPanel([
      environment("env_1", "dev"),
      environment("env_2", "prod", { level: "read" }),
    ]);
    await settle();

    expect(
      document.querySelector('button[aria-label="Actions for dev"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('button[aria-label="Actions for prod"]'),
    ).toBeNull();
  });

  it("opens the rename dialog with the environment's name", async () => {
    mountPanel([environment("env_1", "dev")]);
    await settle();

    await choose("Actions for dev", "Rename");

    expect(dialog()?.getAttribute("aria-label")).toBe("Rename environment");
    expect(
      dialog()?.querySelector<HTMLInputElement>('input[name="resource-name"]')
        ?.value,
    ).toBe("dev");
  });

  it("protects an unprotected environment from its menu", async () => {
    mountPanel([environment("env_1", "dev")]);
    await settle();

    await choose("Actions for dev", "Protect");

    expect(environmentsApi.setEnvironmentProtected).toHaveBeenCalledWith(
      "env_1",
      true,
    );
  });

  it("shows why a protection change failed", async () => {
    vi.mocked(environmentsApi.setEnvironmentProtected).mockRejectedValue(
      new Error(""),
    );
    mountPanel([environment("env_1", "dev")]);
    await settle();

    await choose("Actions for dev", "Protect");

    expect(document.body.textContent).toContain(
      "Could not change the environment's protection.",
    );
  });

  it("sends the switched value from the protection switch", async () => {
    mountPanel([environment("env_1", "dev", { protected: true })]);
    await settle();

    document
      .querySelector<HTMLInputElement>(
        '[data-testid="settings-environment"] input[type="checkbox"]',
      )!
      .click();
    await settle();

    expect(environmentsApi.setEnvironmentProtected).toHaveBeenLastCalledWith(
      "env_1",
      false,
    );
  });

  it("asks before deleting an environment from its menu", async () => {
    mountPanel([environment("env_1", "dev")]);
    await settle();

    await choose("Actions for dev", "Delete environment");

    expect(dialog()?.getAttribute("aria-label")).toBe("Delete dev?");
  });

  it("closes the delete confirm from Cancel", async () => {
    mountPanel([environment("env_1", "dev")]);
    await settle();
    await choose("Actions for dev", "Delete environment");

    button("Cancel").click();
    await nextTick();

    expect(dialog()).toBeNull();
    expect(environmentsApi.deleteEnvironment).not.toHaveBeenCalled();
  });

  async function submitProjectName(host: HTMLElement, value: string) {
    const input = host.querySelector<HTMLInputElement>(
      'input[name="projectName"]',
    )!;
    input.value = value;
    input.dispatchEvent(new Event("input"));
    await nextTick();
    host.querySelector("form")!.dispatchEvent(new Event("submit"));
    await settle();
  }

  it("renames the project from its name field", async () => {
    vi.mocked(projectsApi.renameProject).mockResolvedValue({
      ...payments,
      name: "billing",
    });
    const host = mountPanel([environment("env_1", "dev")]);

    await submitProjectName(host, "billing");

    expect(projectsApi.renameProject).toHaveBeenCalledWith("prj_1", "billing");
  });

  it("shows why a rename failed", async () => {
    vi.mocked(projectsApi.renameProject).mockRejectedValue(new Error(""));
    const host = mountPanel([environment("env_1", "dev")]);

    await submitProjectName(host, "billing");

    expect(host.textContent).toContain("Could not rename the project.");
  });

  it("asks before deleting the project and says what goes with it", async () => {
    const host = mountPanel([environment("env_1", "dev")]);

    host
      .querySelector<HTMLButtonElement>('[data-testid="delete-project"]')!
      .click();
    await nextTick();

    expect(dialog()?.getAttribute("aria-label")).toBe("Delete payments?");
    expect(dialog()?.textContent).toMatch(/Every environment/);
  });
});
