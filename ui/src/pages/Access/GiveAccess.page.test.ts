/* eslint-disable vue/one-component-per-file */
import { createApp, defineComponent, h } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installQueryLayer } from "~/tests/pinia";
import * as accessApi from "~/services/access.api";
import * as projectsApi from "~/services/projects.api";
import * as environmentsApi from "~/services/environments.api";
import * as usersApi from "~/services/users.api";
import * as agentsApi from "~/services/agents.api";
import type { Environment, Project } from "~/services";
import { useAuthStore } from "~/stores/auth.store";
import {
  accessFixture,
  grantFixture,
  groupDetailFixture,
  groupSummaryFixture,
  lead,
  maya,
  reader,
  reviewBot,
  root,
  settle,
  signInAs,
} from "~/tests/people";

const { route, push } = await vi.hoisted(async () => {
  const { reactive } = await import("vue");
  return {
    route: reactive({
      name: "user-access-give" as string,
      params: { userId: "usr_maya" } as Record<string, string>,
    }),
    push: vi.fn(),
  };
});

vi.mock("vue-router", () => ({
  useRoute: () => route,
  useRouter: () => ({ push }),
}));
vi.mock("~/services/access.api", async (original) => ({
  ...(await original<typeof accessApi>()),
  fetchUserAccess: vi.fn(),
  fetchGroup: vi.fn(),
  fetchGroups: vi.fn(),
  fetchProjectAccess: vi.fn(),
  setGrant: vi.fn(),
}));
vi.mock("~/services/projects.api");
vi.mock("~/services/environments.api");
vi.mock("~/services/users.api");
vi.mock("~/services/agents.api");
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

import GiveAccessPage from "./GiveAccess.page.vue";

const project = (overrides: Partial<Project>): Project => ({
  id: "prj_pay",
  name: "payments",
  level: "project_manager",
  createdAt: "",
  updatedAt: "",
  ...overrides,
});
const environment = (overrides: Partial<Environment>): Environment => ({
  id: "env_staging",
  projectId: "prj_pay",
  projectName: "payments",
  name: "staging",
  protected: false,
  level: "manage",
  createdAt: "",
  updatedAt: "",
  ...overrides,
});

const prodGrant = grantFixture({
  id: "grt_prod",
  scopeType: "environment",
  scopeId: "env_prod",
  scopeLabel: "payments/prod",
  level: "metadata",
});

let app: ReturnType<typeof createApp> | null = null;

async function mountPage(): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(GiveAccessPage) });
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
  app.mount(host);
  await settle();
  await settle();
  return host;
}

const byTestId = (id: string) =>
  document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

function button(text: string): HTMLButtonElement {
  const found = Array.from(document.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim().includes(text),
  );
  if (!found) throw new Error(`No button "${text}"`);
  return found;
}

function radio(name: string, value: string): void {
  document
    .querySelector<HTMLInputElement>(`input[name="${name}"][value="${value}"]`)!
    .dispatchEvent(new Event("change"));
}

async function choose(picker: string, label: string): Promise<void> {
  byTestId(picker)!.click();
  await settle();
  button(label).click();
  await settle();
}

function typeInto(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event("input"));
}

beforeEach(() => {
  route.name = "user-access-give";
  route.params = { userId: "usr_maya" };
  vi.mocked(agentsApi.fetchAgent).mockResolvedValue(reviewBot);
  vi.mocked(agentsApi.fetchAgentAccess).mockResolvedValue(
    accessFixture({
      userId: "usr_bot",
      email: "review-bot",
      roleName: "AI agent",
      grants: [],
    }),
  );
  vi.mocked(accessApi.fetchUserAccess).mockResolvedValue(
    accessFixture({ grants: [grantFixture(), prodGrant] }),
  );
  vi.mocked(projectsApi.listProjects).mockResolvedValue([
    project({ id: "prj_search", name: "search", level: "read" }),
    project({}),
    project({ id: "prj_data", name: "data" }),
  ]);
  vi.mocked(environmentsApi.listEnvironments).mockResolvedValue([
    environment({}),
    environment({ id: "env_prod", name: "prod", protected: true }),
    environment({ id: "env_qa", name: "qa" }),
    environment({ id: "env_data", projectId: "prj_data", name: "main" }),
  ]);
  vi.mocked(accessApi.setGrant).mockResolvedValue(grantFixture());
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

function manyProjectsAndEnvironments(): void {
  vi.mocked(projectsApi.listProjects).mockResolvedValue(
    Array.from({ length: 8 }, (_, index) =>
      project({ id: `prj_${index}`, name: `proj${index}` }),
    ),
  );
  vi.mocked(environmentsApi.listEnvironments).mockResolvedValue(
    Array.from({ length: 8 }, (_, index) =>
      environment({
        id: `env_${index}`,
        projectId: "prj_0",
        name: `env${index}`,
      }),
    ),
  );
}

const projectSearch = () =>
  document.querySelector<HTMLInputElement>(
    '[data-testid="project-search"] input',
  )!;

describe("Give access page for a person", () => {
  it("asks for a project before anything else", async () => {
    signInAs(["users.view"]);
    await mountPage();

    expect(byTestId("give-access-review")?.textContent).toContain(
      "Choose a project to see what changes.",
    );
  });

  it("asks for an environment once Environments is chosen", async () => {
    signInAs(["users.view"]);
    await mountPage();
    await choose("project-picker", "payments");

    radio("grant-where", "environment");
    await settle();

    expect(byTestId("give-access-review")?.textContent).toContain(
      "Choose at least one environment.",
    );
  });

  it("chooses every environment of the project with Choose all", async () => {
    signInAs(["users.view"]);
    await mountPage();
    await choose("project-picker", "payments");
    radio("grant-where", "environment");
    await settle();

    button("Choose all").click();
    await settle();

    expect(byTestId("environment-choices")?.textContent).toContain(
      "3 of 3 chosen",
    );
  });

  it("says when the chosen level changes nothing", async () => {
    signInAs(["users.view"]);
    await mountPage();
    await choose("project-picker", "payments");
    radio("grant-where", "environment");
    await settle();
    const prod = document.querySelector<HTMLInputElement>(
      '[data-testid="environment-choices"] input[type="checkbox"]',
    )!;
    prod.checked = true;
    prod.dispatchEvent(new Event("change"));
    await settle();

    radio("grant-level", "metadata");
    await settle();

    expect(byTestId("planned-grant")?.textContent).toContain("no change");
  });

  it("gives access to the picked project and goes back", async () => {
    signInAs(["users.view"]);
    await mountPage();
    await choose("project-picker", "payments");
    radio("grant-where", "project");
    radio("grant-level", "read");
    await settle();

    byTestId("give-access-page")!.dispatchEvent(new Event("submit"));
    await settle();

    expect(accessApi.setGrant).toHaveBeenCalledWith({
      principalType: "user",
      principalId: "usr_maya",
      scopeType: "project",
      scope: "prj_pay",
      level: "read",
    });
    expect(push).toHaveBeenCalledWith({
      name: "user-access",
      params: { userId: "usr_maya" },
    });
  });

  it("says when no project matches the search", async () => {
    manyProjectsAndEnvironments();
    signInAs(["users.view"]);
    await mountPage();

    byTestId("project-picker")!.click();
    await settle();
    typeInto(projectSearch(), "nothing");
    await settle();
    expect(document.body.textContent).toContain('No projects match "nothing"');
  });

  it("picks a project found by the search", async () => {
    manyProjectsAndEnvironments();
    signInAs(["users.view"]);
    await mountPage();

    byTestId("project-picker")!.click();
    await settle();
    typeInto(projectSearch(), "proj0");
    await settle();
    button("proj0").click();
    await settle();
    expect(byTestId("project-picker")!.textContent).toContain("proj0");
  });

  it("says when no environment matches the search", async () => {
    manyProjectsAndEnvironments();
    signInAs(["users.view"]);
    await mountPage();

    byTestId("project-picker")!.click();
    await settle();
    button("proj0").click();
    await settle();
    radio("grant-where", "environment");
    await settle();
    const envSearch = document.querySelector<HTMLInputElement>(
      '[data-testid="environment-choices"] input[type="search"]',
    )!;
    typeInto(envSearch, "zzz");
    await settle();
    expect(byTestId("environment-choices")?.textContent).toContain(
      'No environments match "zzz"',
    );
  });

  it("says when you manage no project and goes back", async () => {
    vi.mocked(projectsApi.listProjects).mockResolvedValue([
      project({ level: "read" }),
    ]);
    signInAs(["users.view"]);
    const host = await mountPage();

    expect(host.textContent).toContain("You don't manage any project");
    button("Back").click();
    expect(push).toHaveBeenCalledWith({
      name: "user-access",
      params: { userId: "usr_maya" },
    });
  });

  it("says why their access didn't load and tries again", async () => {
    vi.mocked(accessApi.fetchUserAccess).mockRejectedValue(new Error(""));
    signInAs(["users.view"]);
    const host = await mountPage();

    expect(host.textContent).toContain("Could not load their access.");
    button("Try again").click();
    await settle();
    expect(accessApi.fetchUserAccess).toHaveBeenCalledTimes(2);
  });

  it("explains a group's cap", async () => {
    route.name = "group-access-give";
    route.params = { groupId: "grp_backend" };
    vi.mocked(accessApi.fetchGroup).mockResolvedValue(groupDetailFixture());
    signInAs(["groups.manage"]);
    const host = await mountPage();

    expect(host.textContent).toContain(
      "Everyone in the group gets this access",
    );
  });

  it("tells an agent owner they reach nothing to share", async () => {
    route.name = "agent-access-give";
    route.params = { agentId: "usr_bot" };
    vi.mocked(projectsApi.listProjects).mockResolvedValue([]);
    vi.mocked(environmentsApi.listEnvironments).mockResolvedValue([]);
    signInAs(["tokens.personal", "agents.view"], {
      adminId: "usr_maya",
      role: "member",
    });
    const host = await mountPage();

    expect(host.textContent).toContain("You don't reach any project yet");
  });

  it("offers your own agent every project you reach", async () => {
    route.name = "agent-access-give";
    route.params = { agentId: "usr_bot" };
    vi.mocked(projectsApi.listProjects).mockResolvedValue([
      project({ level: "write" }),
    ]);
    signInAs(["tokens.personal", "agents.view"], {
      adminId: "usr_maya",
      role: "member",
    });
    const host = await mountPage();

    expect(host.textContent).toContain(
      "Your agent can get any project you reach",
    );
  });
});

describe("Give access page from a project", () => {
  beforeEach(() => {
    route.name = "project-access-give";
    route.params = { projectRef: "payments" };
    vi.mocked(accessApi.fetchProjectAccess).mockResolvedValue({
      project: project({}),
      environments: [
        environment({}),
        environment({ id: "env_prod", name: "prod", protected: true }),
      ],
      grants: [grantFixture({ scopeId: "prj_pay", level: "write" }), prodGrant],
    });
    vi.mocked(usersApi.fetchUsers).mockResolvedValue([
      root,
      lead,
      reader,
      maya,
    ]);
    vi.mocked(agentsApi.fetchAgents).mockResolvedValue([reviewBot]);
    vi.mocked(accessApi.fetchGroups).mockResolvedValue([
      groupSummaryFixture({ memberCount: 1 }),
    ]);
  });

  it("gives access on the project to the person picked", async () => {
    signInAs(["users.view", "groups.manage", "agents.manage"]);
    await mountPage();
    await choose("principal-picker", "maya@dopbase.com");
    radio("grant-level", "read");
    await settle();

    byTestId("give-access-page")!.dispatchEvent(new Event("submit"));
    await settle();

    expect(accessApi.setGrant).toHaveBeenCalledWith({
      principalType: "user",
      principalId: "usr_maya",
      scopeType: "project",
      scope: "prj_pay",
      level: "read",
    });
  });

  it("offers people, AI agents and groups when RBAC is on", async () => {
    signInAs(["users.view", "groups.manage", "agents.manage"]);
    const host = await mountPage();

    expect(host.textContent).toContain(
      "Give a person, AI agent or group access to",
    );
    expect(host.textContent).toContain("People, AI agents and groups.");
  });

  it("offers only AI agents when RBAC is off", async () => {
    signInAs(["agents.manage"]);
    useAuthStore().session!.features = [];
    const host = await mountPage();

    expect(host.textContent).toContain("Give an AI agent access to");
    expect(host.textContent).toContain("AI agents only.");
    expect(byTestId("principal-picker")?.textContent).toContain(
      "Choose an AI agent",
    );
  });

  it("says when there's nobody you can list", async () => {
    signInAs([]);
    const host = await mountPage();

    expect(host.textContent).toContain("There's nobody you can list.");
  });

  it("says when you don't manage the project", async () => {
    vi.mocked(accessApi.fetchProjectAccess).mockResolvedValue({
      project: project({ level: "read" }),
      environments: [],
      grants: [],
    });
    signInAs(["users.view"]);
    const host = await mountPage();

    expect(host.textContent).toContain("You don't manage this project");
  });
});
