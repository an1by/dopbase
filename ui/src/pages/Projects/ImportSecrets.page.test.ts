import { createApp, h, nextTick, reactive } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as secretsApi from "~/services/secrets.api";
import { ApiError } from "~/services/http.client";
import { useImportStore } from "~/stores/import.store";
import { installQueryLayer } from "~/tests/pinia";
import { settle } from "~/tests/people";

vi.mock("~/services/secrets.api");
vi.mock("~/services/auth.api");
const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
const route = reactive({
  params: { projectRef: "payments", environmentName: "dev" },
});
vi.mock("vue-router", () => ({
  useRoute: () => route,
  useRouter: () => navigation,
}));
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

import ImportSecretsPage from "./ImportSecrets.page.vue";

let app: ReturnType<typeof createApp> | null = null;

function mountPage(): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(ImportSecretsPage) });
  installQueryLayer(app);
  app.mount(host);
  return host;
}

function button(host: HTMLElement, text: string): HTMLButtonElement {
  return Array.from(host.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === text,
  )!;
}

beforeEach(() => {
  vi.resetAllMocks();
  useImportStore().begin({
    environmentId: "env_1",
    environmentName: "dev",
    fileName: "app.env",
    entries: [
      { key: "API_KEY", value: "fixture-a" },
      { key: "PORT", value: "3000" },
    ],
    errors: ["line 3: missing ="],
  });
  vi.mocked(secretsApi.importSecrets).mockResolvedValue({
    addedKeys: ["API_KEY"],
    updatedKeys: ["PORT"],
    unchangedKeys: [],
    deletedKeys: [],
    dryRun: true,
    revision: "revision-1",
  });
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("Import secrets page", () => {
  it("lists the parsed keys and the skipped lines, never the values", () => {
    const host = mountPage();

    expect(host.textContent).toContain("app.env");
    expect(host.textContent).toContain("API_KEY");
    expect(host.textContent).toContain("1 line(s) were skipped");
    expect(host.textContent).not.toContain("fixture-a");
  });

  it("Validate shows the dry run for the mode you chose", async () => {
    const host = mountPage();
    const select = host.querySelector("select")!;
    select.value = "replace";
    select.dispatchEvent(new Event("change"));

    button(host, "Validate").click();
    await settle();
    await nextTick();

    expect(secretsApi.importSecrets).toHaveBeenCalledWith(
      "env_1",
      expect.objectContaining({ mode: "replace", dryRun: true }),
      expect.any(AbortSignal),
    );
    expect(host.textContent).toContain("mode: replace");
    expect(host.textContent).toContain("added (1)");
    expect(host.textContent).toContain("updated (1)");
  });

  it("Back returns from the dry run to the review", async () => {
    const host = mountPage();
    button(host, "Validate").click();
    await settle();
    await nextTick();

    button(host, "Back").click();
    await nextTick();

    expect(button(host, "Apply import")).toBeUndefined();
    expect(button(host, "Validate")).toBeDefined();
  });

  it("shows an apply failure", async () => {
    const host = mountPage();
    button(host, "Validate").click();
    await settle();
    vi.mocked(secretsApi.importSecrets).mockRejectedValueOnce(
      new Error("boom"),
    );

    button(host, "Apply import").click();
    await settle();
    await nextTick();

    expect(host.textContent).toContain("boom");
  });

  it("says why Validate failed", async () => {
    vi.mocked(secretsApi.importSecrets).mockRejectedValueOnce(
      new Error("boom"),
    );
    const host = mountPage();

    button(host, "Validate").click();
    await settle();
    await nextTick();

    expect(host.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
      "boom",
    );
  });

  it("drops back to the review and asks for a new preview when the secrets changed", async () => {
    const host = mountPage();
    button(host, "Validate").click();
    await settle();
    vi.mocked(secretsApi.importSecrets).mockRejectedValueOnce(
      new ApiError(409, { IMPORT_PREVIEW_STALE: "Changed." }),
    );

    button(host, "Apply import").click();
    await settle();
    await nextTick();

    expect(button(host, "Validate")).toBeDefined();
    expect(host.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
      "The secrets changed. Preview the import again.",
    );
  });

  it.each(["payments", "env_1", "Cancel"])(
    "goes back to the environment from %s",
    (label) => {
      const host = mountPage();

      button(host, label).click();

      expect(navigation.push).toHaveBeenLastCalledWith({
        name: "environment",
        params: route.params,
      });
    },
  );
});
