import { createApp, defineComponent, h, nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as compareApi from "~/services/compare.api";
import * as secretsApi from "~/services/secrets.api";
import { ApiError } from "~/services/http.client";
import type { Environment } from "~/services";

vi.mock("~/services/compare.api", async (original) => ({
  ...(await original<typeof compareApi>()),
  compareEnvironments: vi.fn(),
  copySecret: vi.fn(),
}));

vi.mock("~/services/secrets.api", async (original) => ({
  ...(await original<typeof secretsApi>()),
  setSecret: vi.fn(),
}));

import ComparePanel from "./ComparePanel.vue";

function environment(id: string, name: string): Environment {
  return {
    id,
    projectId: "prj_pay",
    projectName: "payments",
    name,
    level: "manage",
    createdAt: "",
    updatedAt: "",
  };
}

const [prod, staging, dev, qa] = [
  environment("env_prod", "prod"),
  environment("env_staging", "staging"),
  environment("env_dev", "dev"),
  environment("env_qa", "qa"),
];
const column = (env: Environment) => ({
  id: env.id,
  name: env.name,
  protected: false,
  level: "manage" as const,
  valuesCompared: true,
});

let app: ReturnType<typeof createApp> | null = null;

/** Renders a link's text and keeps where it points, without a router. */
const RouterLinkStub = defineComponent({
  props: { to: { type: Object, required: true } },
  setup(props, { slots }) {
    return () =>
      h("a", { "data-to": JSON.stringify(props.to) }, slots.default?.());
  },
});
const onNewEnvironment = vi.fn();

function mountPanel(environments: Environment[]): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp(() =>
    h(ComparePanel, {
      environment: prod,
      environments,
      canCreateEnvironment: true,
      onNewEnvironment,
    }),
  );
  app.component("RouterLink", RouterLinkStub);
  app.mount(host);
  return host;
}

beforeEach(() => {
  localStorage.clear();
  vi.mocked(compareApi.compareEnvironments).mockImplementation(
    async (_base, ids) => ({
      base: column(prod),
      environments: ids.map((id) =>
        column([staging, dev, qa].find((env) => env.id === id)!),
      ),
      keys: [
        {
          key: "FEATURE_FLAGS",
          base: null,
          others: ids.map(() => ({ version: 1, sameAsBase: null })),
        },
      ],
    }),
  );
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

const add = () => document.querySelector('[data-testid="compare-add"]');

describe("ComparePanel", () => {
  it("starts with one environment and hides Add environment at three", async () => {
    mountPanel([prod, staging, dev, qa, environment("env_uat", "uat")]);
    await vi.waitFor(() =>
      expect(
        document.querySelectorAll('[data-testid="compare-chip"]'),
      ).toHaveLength(1),
    );
    expect(add()).not.toBeNull();

    for (const name of ["dev", "qa"]) {
      (add() as HTMLButtonElement).click();
      await nextTick();
      Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
        .find((item) => item.textContent?.includes(name))!
        .click();
      await nextTick();
    }

    expect(
      document.querySelectorAll('[data-testid="compare-chip"]'),
    ).toHaveLength(3);
    expect(add()).toBeNull();
    expect(
      document.querySelector('[data-testid="compare-limit"]')?.textContent,
    ).toContain("3 at a time");
  });

  it("offers New environment when there's nothing to compare", async () => {
    const host = mountPanel([prod]);
    await nextTick();

    Array.from(host.querySelectorAll("button"))
      .find((button) => button.textContent?.includes("New environment"))!
      .click();

    expect(onNewEnvironment).toHaveBeenCalledOnce();
  });

  describe("the fill dialog from a Not set cell", () => {
    const cell = () =>
      document.querySelector<HTMLButtonElement>(
        'button[aria-label="Set FEATURE_FLAGS in prod"]',
      );
    const dialog = () => document.querySelector('[data-testid="fill-dialog"]');

    async function openFill(): Promise<void> {
      localStorage.setItem(
        "dopbase.compare.prj_pay",
        JSON.stringify(["env_staging", "env_dev"]),
      );
      mountPanel([prod, staging, dev]);
      await vi.waitFor(() => expect(cell()).not.toBeNull());
      cell()!.click();
      await nextTick();
    }

    it("offers to match each environment that has the key", async () => {
      await openFill();

      const choices = Array.from(
        dialog()!.querySelectorAll<HTMLInputElement>(
          'input[name="fill-choice"]',
        ),
      ).map((input) => input.value);
      expect(choices).toEqual(["env_staging", "env_dev", "own", "file"]);
    });

    it("shows the upload box only for the file choice", async () => {
      await openFill();
      const drop = () =>
        dialog()!.querySelector('[data-testid="secret-file-drop"]');
      expect(drop()).toBeNull();

      dialog()!
        .querySelector<HTMLInputElement>(
          'input[name="fill-choice"][value="file"]',
        )!
        .click();
      await nextTick();

      expect(drop()).not.toBeNull();
    });
  });

  it("links to the base's Secrets above the table", async () => {
    mountPanel([prod, staging]);
    const policy = () =>
      document.querySelector('[data-testid="compare-policy"]');
    await vi.waitFor(() => expect(policy()).not.toBeNull());

    const link = policy()!.querySelector("a")!;
    expect(link.textContent).toContain("prod");
    expect(JSON.parse(link.dataset.to!)).toEqual({
      name: "environment",
      params: { projectRef: "payments", environmentName: "prod" },
    });
  });
});

describe("ComparePanel states and fills", () => {
  const button = (text: string) =>
    Array.from(document.querySelectorAll("button")).find((candidate) =>
      candidate.textContent?.trim().startsWith(text),
    );

  it("shows why a comparison failed", async () => {
    vi.mocked(compareApi.compareEnvironments).mockRejectedValueOnce(
      new Error("Compare is down."),
    );
    mountPanel([prod, staging]);

    await vi.waitFor(() =>
      expect(document.body.textContent).toContain("Compare is down."),
    );
  });

  it("compares again from Try again", async () => {
    vi.mocked(compareApi.compareEnvironments).mockRejectedValueOnce(
      new Error("Compare is down."),
    );
    mountPanel([prod, staging]);
    await vi.waitFor(() => expect(button("Try again")).toBeDefined());

    button("Try again")!.click();

    await vi.waitFor(() =>
      expect(
        document.querySelector('[data-testid="compare-table"]'),
      ).not.toBeNull(),
    );
  });

  it("stops comparing once the last column is removed", async () => {
    mountPanel([prod, staging]);
    const table = () => document.querySelector('[data-testid="compare-table"]');
    await vi.waitFor(() => expect(table()).not.toBeNull());

    document
      .querySelector<HTMLButtonElement>(
        'button[aria-label="Stop comparing with staging"]',
      )!
      .click();
    await nextTick();

    expect(
      document.querySelectorAll('[data-testid="compare-chip"]'),
    ).toHaveLength(0);
    expect(table()).toBeNull();
    expect(
      document.querySelector('[data-testid="compare-skeleton"]'),
    ).toBeNull();
  });

  describe("with a names-only column", () => {
    beforeEach(() => {
      vi.mocked(compareApi.compareEnvironments).mockResolvedValue({
        base: column(prod),
        environments: [
          { ...column(staging), valuesCompared: false },
          column(dev),
        ],
        keys: [
          {
            key: "API_KEY",
            base: 2,
            others: [
              { version: 1, sameAsBase: null },
              { version: 1, sameAsBase: false },
            ],
          },
          {
            key: "LOG_LEVEL",
            base: 1,
            others: [
              { version: 1, sameAsBase: null },
              { version: 1, sameAsBase: true },
            ],
          },
        ],
      });
    });
    const rows = () => document.querySelectorAll('[data-testid="compare-row"]');

    async function mounted(): Promise<void> {
      mountPanel([prod, staging]);
      await vi.waitFor(() => expect(rows().length).toBeGreaterThan(0));
    }

    it("says which column shows names only", async () => {
      await mounted();

      expect(document.body.textContent).toContain(
        "You see names only in staging, so its column shows",
      );
    });

    it("marks the names-only column's header", async () => {
      await mounted();

      const headers = Array.from(
        document.querySelectorAll('[role="columnheader"]'),
      ).map((header) => header.textContent?.includes("Names only"));
      expect(headers).toEqual([false, false, true, false]);
    });

    it("counts the keys that differ", async () => {
      await mounted();

      expect(
        document.querySelector('[data-testid="compare-summary"]')?.textContent,
      ).toContain("1 key differs");
    });

    it("says when no key matches the filter", async () => {
      await mounted();
      const filter = document.querySelector<HTMLInputElement>(
        'input[placeholder="Filter keys"]',
      )!;

      filter.value = " nothing ";
      filter.dispatchEvent(new Event("input"));
      await nextTick();

      expect(document.body.textContent).toContain('No keys match "nothing"');
    });

    it("shows the keys that are the same from below the table", async () => {
      await mounted();
      expect(rows()).toHaveLength(1);

      document
        .querySelector<HTMLButtonElement>('[data-testid="compare-show-same"]')!
        .click();
      await nextTick();

      expect(rows()).toHaveLength(2);
    });
  });

  describe("when every key matches", () => {
    beforeEach(() => {
      vi.mocked(compareApi.compareEnvironments).mockResolvedValue({
        base: column(prod),
        environments: [column(staging)],
        keys: [
          { key: "A", base: 1, others: [{ version: 1, sameAsBase: true }] },
          { key: "B", base: 1, others: [{ version: 1, sameAsBase: true }] },
        ],
      });
    });

    it("says the base matches the compared environments", async () => {
      mountPanel([prod, staging]);

      await vi.waitFor(() =>
        expect(document.body.textContent).toContain("prod matches staging"),
      );
    });

    it("lists every key under All keys", async () => {
      mountPanel([prod, staging]);
      await vi.waitFor(() =>
        expect(
          document.querySelector('[data-testid="compare-summary"]'),
        ).not.toBeNull(),
      );

      button("All keys")!.click();
      await nextTick();

      expect(
        document.querySelectorAll('[data-testid="compare-row"]'),
      ).toHaveLength(2);
    });
  });

  describe("filling from the phone cards", () => {
    const dialog = () => document.querySelector('[data-testid="fill-dialog"]');
    const choose = (value: string) =>
      dialog()!
        .querySelector<HTMLInputElement>(
          `input[name="fill-choice"][value="${value}"]`,
        )!
        .dispatchEvent(new Event("change"));
    const submit = () =>
      dialog()!.dispatchEvent(new Event("submit", { cancelable: true }));

    async function openFromCard(): Promise<void> {
      mountPanel([prod, staging]);
      const cardCell = () =>
        document.querySelector<HTMLButtonElement>(
          '[data-testid="compare-cards"] button[aria-label="Set FEATURE_FLAGS in prod"]',
        );
      await vi.waitFor(() => expect(cardCell()).not.toBeNull());
      cardCell()!.click();
      await nextTick();
    }

    async function typeOwnValue(value: string): Promise<void> {
      choose("own");
      await nextTick();
      const textarea = dialog()!.querySelector("textarea")!;
      textarea.value = value;
      textarea.dispatchEvent(new Event("input"));
      await nextTick();
    }

    it("saves a dropped file", async () => {
      await openFromCard();
      choose("file");
      await nextTick();
      const drop = new Event("drop", { bubbles: true, cancelable: true });
      Object.defineProperty(drop, "dataTransfer", {
        value: { files: [new File(["pem"], "a.pem")] },
      });
      dialog()!
        .querySelector('[data-testid="secret-file-drop"]')!
        .dispatchEvent(drop);
      await vi.waitFor(() => expect(dialog()!.textContent).toContain("a.pem"));

      submit();

      await vi.waitFor(() =>
        expect(secretsApi.setSecret).toHaveBeenCalledWith(
          "env_prod",
          "FEATURE_FLAGS",
          "pem",
          { createOnly: true, file: { name: "a.pem", encoding: "text" } },
        ),
      );
    });

    it("keeps the dialog open with the reason when the key was set meanwhile", async () => {
      vi.mocked(secretsApi.setSecret).mockRejectedValueOnce(
        new ApiError(409, { SECRET_EXISTS: "set" }),
      );
      await openFromCard();
      await typeOwnValue("on");

      submit();

      await vi.waitFor(() =>
        expect(dialog()?.textContent).toContain("It was set since this page"),
      );
    });

    it("saves a value of its own", async () => {
      vi.mocked(secretsApi.setSecret).mockResolvedValue({
        key: "FEATURE_FLAGS",
        version: 1,
        createdAt: "",
        updatedAt: "",
      } as Awaited<ReturnType<typeof secretsApi.setSecret>>);
      await openFromCard();
      await typeOwnValue("on");

      submit();

      await vi.waitFor(() =>
        expect(
          document.querySelector('[data-testid="compare-filled"]')?.textContent,
        ).toContain("FEATURE_FLAGS set in prod."),
      );
      expect(secretsApi.setSecret).toHaveBeenCalledWith(
        "env_prod",
        "FEATURE_FLAGS",
        "on",
        { createOnly: true },
      );
      expect(dialog()).toBeNull();
    });
  });

  it("closes the fill dialog on Cancel", async () => {
    mountPanel([prod, staging]);
    const cell = () =>
      document.querySelector<HTMLButtonElement>(
        'button[aria-label="Set FEATURE_FLAGS in prod"]',
      );
    await vi.waitFor(() => expect(cell()).not.toBeNull());
    cell()!.click();
    await nextTick();
    button("Cancel")!.click();
    await nextTick();
    expect(document.querySelector('[data-testid="fill-dialog"]')).toBeNull();
  });
});
