/* eslint-disable vue/one-component-per-file */
import { createApp, nextTick, type Component } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Environment, Project } from "~/services";

const { narrow } = await vi.hoisted(async () => {
  const { ref } = await import("vue");
  return { narrow: ref(false) };
});

vi.mock("~/composable", async (original) => ({
  ...(await original<typeof import("~/composable")>()),
  useMediaQuery: () => narrow,
}));

import ContextBar from "./ContextBar.vue";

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

const dev = environment("env_1", "dev");
const prod = environment("env_2", "prod", { protected: true, level: "read" });

let app: ReturnType<typeof createApp> | null = null;
const onSwitchEnvironment = vi.fn();
const onSwitchProject = vi.fn();
const onNewEnvironment = vi.fn();

/** Renders a component into the page and keeps it for `afterEach`. */
function mount(component: Component, props: Record<string, unknown>) {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp(component, props);
  app.mount(host);
  return host;
}

function mountBar(): HTMLElement {
  return mount(ContextBar, {
    projectName: "payments",
    projectId: "prj_1",
    projects: [payments, { ...payments, id: "prj_2", name: "search" }],
    environments: [dev, prod],
    environment: dev,
    meter: { label: "Manage", filled: 4, strong: true },
    showRun: true,
    canCreateEnvironment: true,
    onSwitchEnvironment,
    onSwitchProject,
    onNewEnvironment,
  });
}

function sheetRow(name: string): HTMLButtonElement | undefined {
  return Array.from(
    document.querySelectorAll<HTMLButtonElement>(
      '[data-testid="switcher-sheet"] button',
    ),
  ).find((row) => row.textContent?.includes(name));
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  narrow.value = false;
  vi.clearAllMocks();
});

describe("ContextBar", () => {
  it("opens a dropdown on wider screens", async () => {
    const host = mountBar();

    host
      .querySelector<HTMLButtonElement>('[data-testid="environment-switcher"]')!
      .click();
    await nextTick();

    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="switcher-sheet"]')).toBeNull();
    expect(
      document
        .querySelector('[role="menuitemradio"][aria-checked="true"]')
        ?.textContent?.trim(),
    ).toContain("dev");
  });

  it("shows the open environment's ID next to the switchers", () => {
    const host = mountBar();

    const ids = host.querySelectorAll('[data-testid="environment-id"]');
    // One chip sits in the breadcrumb, the other in the phone row; CSS
    // shows one of them.
    expect(ids).toHaveLength(2);
    expect(host.querySelector("nav")?.textContent).toContain("env_1");
    expect(
      host.querySelector('[data-testid="context-actions"]')?.textContent,
    ).toContain("env_1");
  });

  it("offers New environment from the switcher", async () => {
    const host = mountBar();
    host
      .querySelector<HTMLButtonElement>('[data-testid="environment-switcher"]')!
      .click();
    await nextTick();

    document
      .querySelector<HTMLButtonElement>('[data-testid="new-environment"]')!
      .click();

    expect(onNewEnvironment).toHaveBeenCalledOnce();
  });

  it("offers New environment from the switcher in a project without any", async () => {
    const host = mount(ContextBar, {
      projectName: "payments",
      projectId: "prj_1",
      projects: [payments],
      environments: [],
      environment: null,
      meter: null,
      showRun: false,
      canCreateEnvironment: true,
      onNewEnvironment,
    });

    host
      .querySelector<HTMLButtonElement>('[data-testid="environment-switcher"]')!
      .click();
    await nextTick();
    document
      .querySelector<HTMLButtonElement>('[data-testid="new-environment"]')!
      .click();

    expect(onNewEnvironment).toHaveBeenCalledOnce();
  });

  it("opens New environment straight away on phones when there are none", async () => {
    narrow.value = true;
    const host = mount(ContextBar, {
      projectName: "payments",
      projectId: "prj_1",
      projects: [payments],
      environments: [],
      environment: null,
      meter: null,
      showRun: false,
      canCreateEnvironment: true,
      onNewEnvironment,
    });

    host
      .querySelector<HTMLButtonElement>('[data-testid="environment-switcher"]')!
      .click();
    await nextTick();

    expect(document.querySelector('[data-testid="switcher-sheet"]')).toBeNull();
    expect(onNewEnvironment).toHaveBeenCalledOnce();
  });

  it("shows No environments as plain text to people who can't add one", () => {
    const host = mount(ContextBar, {
      projectName: "payments",
      projectId: "prj_1",
      projects: [payments],
      environments: [],
      environment: null,
      meter: null,
      showRun: false,
      canCreateEnvironment: false,
    });

    expect(
      host.querySelector('[data-testid="no-environments"]')?.textContent,
    ).toContain("No environments");
    expect(
      host.querySelector('[data-testid="environment-switcher"]'),
    ).toBeNull();
  });

  it("offers New environment under the list on phones", async () => {
    narrow.value = true;
    const host = mountBar();
    host
      .querySelector<HTMLButtonElement>('[data-testid="environment-switcher"]')!
      .click();
    await nextTick();

    document
      .querySelector<HTMLButtonElement>('[data-testid="switcher-action"]')!
      .click();
    await nextTick();

    expect(onNewEnvironment).toHaveBeenCalledOnce();
  });

  describe("the environment sheet on phones", () => {
    async function openSheet(): Promise<HTMLButtonElement> {
      narrow.value = true;
      const host = mountBar();
      const trigger = host.querySelector<HTMLButtonElement>(
        '[data-testid="environment-switcher"]',
      )!;
      trigger.click();
      await nextTick();
      return trigger;
    }

    it("opens a bottom sheet instead of a menu", async () => {
      const trigger = await openSheet();

      expect(document.querySelector('[role="menu"]')).toBeNull();
      expect(
        document.querySelector('[data-testid="switcher-sheet"]'),
      ).not.toBeNull();
      expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
      expect(trigger.getAttribute("aria-expanded")).toBe("true");
    });

    it("shows each environment's level and protection", async () => {
      await openSheet();

      expect(sheetRow("prod")!.textContent).toContain("Protected");
      expect(sheetRow("prod")!.textContent).toContain("Read");
      expect(sheetRow("dev")!.textContent).not.toContain("Protected");
      expect(sheetRow("dev")!.textContent).toContain("Manage");
    });

    it("marks the open environment", async () => {
      await openSheet();

      expect(sheetRow("dev")!.getAttribute("aria-current")).toBe("true");
      expect(sheetRow("prod")!.hasAttribute("aria-current")).toBe(false);
    });

    it("switches to the environment you tap", async () => {
      await openSheet();

      sheetRow("prod")!.click();

      expect(onSwitchEnvironment).toHaveBeenCalledWith(prod);
    });

    it("closes once you switch", async () => {
      const trigger = await openSheet();

      sheetRow("prod")!.click();
      await nextTick();

      expect(trigger.getAttribute("aria-expanded")).toBe("false");
    });
  });

  it("switches project from the sheet on phones", async () => {
    narrow.value = true;
    const host = mountBar();

    host
      .querySelector<HTMLButtonElement>('[data-testid="project-switcher"]')!
      .click();
    await nextTick();
    sheetRow("search")!.click();

    expect(onSwitchProject).toHaveBeenCalledWith(
      expect.objectContaining({ id: "prj_2" }),
    );
  });
});

describe("ContextBar dropdowns", () => {
  function menuItem(name: string): HTMLElement | undefined {
    return Array.from(
      document.querySelectorAll<HTMLElement>(
        '[role="menu"] [role^="menuitem"]',
      ),
    ).find((item) => item.textContent?.includes(name));
  }

  const onRun = vi.fn();
  function mountDropdownBar(): HTMLElement {
    return mount(ContextBar, {
      projectName: "payments",
      projectId: "prj_1",
      projects: [payments, { ...payments, id: "prj_2", name: "search" }],
      environments: [dev, prod],
      environment: dev,
      meter: null,
      showRun: true,
      onSwitchEnvironment,
      onSwitchProject,
      onRun,
    });
  }

  it.each([
    {
      what: "project",
      trigger: "project-switcher",
      item: "search",
      handler: onSwitchProject,
      payload: [expect.objectContaining({ id: "prj_2" })],
    },
    {
      what: "environment",
      trigger: "environment-switcher",
      item: "prod",
      handler: onSwitchEnvironment,
      payload: [prod],
    },
  ])(
    "switches $what from its dropdown",
    async ({ trigger, item, handler, payload }) => {
      const host = mountDropdownBar();

      host
        .querySelector<HTMLButtonElement>(`[data-testid="${trigger}"]`)!
        .click();
      await nextTick();
      menuItem(item)!.click();

      expect(handler).toHaveBeenCalledWith(...payload);
    },
  );

  it("opens Run from its button", () => {
    const host = mountDropdownBar();

    host.querySelector<HTMLButtonElement>('[data-testid="run-open"]')!.click();

    expect(onRun).toHaveBeenCalledOnce();
  });

  describe("on a protected environment", () => {
    const plain = environment("env_3", "qa", { level: undefined });
    let bar: { openEnvironmentMenu: () => void };
    let host: HTMLElement;

    function mountProtected(): void {
      host = document.createElement("div");
      document.body.append(host);
      app = createApp(ContextBar, {
        projectName: "payments",
        projectId: "prj_1",
        projects: null,
        environments: [prod, plain],
        environment: prod,
        meter: null,
        showRun: false,
      });
      bar = app.mount(host) as unknown as typeof bar;
    }

    it("says it's protected in the switcher's name", () => {
      mountProtected();

      expect(
        host
          .querySelector('[data-testid="environment-switcher"]')!
          .getAttribute("aria-label"),
      ).toContain(", protected");
    });

    it("opens the environment switcher for the E shortcut", async () => {
      mountProtected();

      bar.openEnvironmentMenu();
      await nextTick();

      expect(document.querySelector('[role="menu"]')).not.toBeNull();
    });

    it("shows no level for an environment without one", async () => {
      mountProtected();

      bar.openEnvironmentMenu();
      await nextTick();

      expect(menuItem("qa")!.textContent!.trim()).toBe("qa");
    });
  });

  it("offers Try again when the project list failed to load", async () => {
    const onRetryProjects = vi.fn();
    const host = mount(ContextBar, {
      projectName: "payments",
      projectId: "prj_1",
      projects: null,
      projectsFailed: true,
      environments: [dev],
      environment: dev,
      meter: null,
      showRun: false,
      onRetryProjects,
    });
    host
      .querySelector<HTMLButtonElement>('[data-testid="project-switcher"]')!
      .click();
    await nextTick();

    document
      .querySelector<HTMLButtonElement>('[data-testid="retry-projects"]')
      ?.click();

    expect(onRetryProjects).toHaveBeenCalledOnce();
  });

  it("shows no environment switcher before environments load", () => {
    narrow.value = true;
    const host = document.createElement("div");
    document.body.append(host);
    app = createApp(ContextBar, {
      projectName: "payments",
      projectId: "prj_1",
      projects: [payments],
      environments: null,
      environment: null,
      meter: null,
      showRun: false,
    });
    app.mount(host);

    expect(
      host.querySelector('[data-testid="environment-switcher"]'),
    ).toBeNull();
    expect(host.querySelector('[data-testid="no-environments"]')).toBeNull();
  });
});

describe("SwitcherSheet", () => {
  it("filters long lists", async () => {
    const { default: SwitcherSheet } = await import("./SwitcherSheet.vue");
    const items = Array.from({ length: 9 }, (_, index) => ({
      id: `env_${index}`,
      name: index === 4 ? "preview-checkout" : `env-${index}`,
    }));
    mount(SwitcherSheet, {
      open: true,
      title: "Switch environment",
      kind: "environment",
      items,
      currentId: null,
    });
    await nextTick();

    const input = document.querySelector<HTMLInputElement>(
      'input[type="search"]',
    )!;
    input.value = "checkout";
    input.dispatchEvent(new Event("input"));
    await nextTick();

    expect(
      document.querySelectorAll('[data-testid="switcher-sheet"] button'),
    ).toHaveLength(1);
  });
});
