import { createApp, h } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as tokensApi from "~/services/personal-tokens.api";
import type { Environment } from "~/services/environments.api";
import { installQueryLayer } from "~/tests/pinia";
import { settle, signInAs } from "~/tests/people";
import PersonalTokenDialog from "./PersonalTokenDialog.vue";

vi.mock("~/services/personal-tokens.api");

const payments = {
  id: "prj_pay",
  name: "payments",
  createdAt: "",
  updatedAt: "",
};
const prod: Environment = {
  id: "env_prod",
  projectId: "prj_pay",
  projectName: "payments",
  name: "prod",
  createdAt: "",
  updatedAt: "",
};

let app: ReturnType<typeof createApp> | null = null;

async function mountDialog(auditOnly = false): Promise<void> {
  signInAs(["tokens.personal"], { adminId: "usr_maya", role: "member" });
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({
    render: () =>
      h(PersonalTokenDialog, {
        open: true,
        auditOnly,
        projects: [payments],
        environments: [prod],
        limits: { level: "read", days: 60 },
      }),
  });
  installQueryLayer(app);
  app.mount(host);
  await settle();
}

function button(text: string): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === text,
  );
}

const summary = () =>
  document.querySelector('[data-testid="personal-token-summary"]')
    ?.textContent ?? "";

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("PersonalTokenDialog", () => {
  it("sums up a Script token as one that reads secrets", async () => {
    await mountDialog();

    document.querySelector<HTMLButtonElement>('[data-value="script"]')!.click();
    await settle();

    expect(summary()).toContain("read secrets in");
  });

  it("sums up the level you pick", async () => {
    await mountDialog();
    document.querySelector<HTMLButtonElement>('[data-value="script"]')!.click();
    await settle();

    const namesOnly = Array.from(
      document.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
    ).find((input) => input.value === "metadata")!;
    namesOnly.dispatchEvent(new Event("change"));
    await settle();

    expect(summary()).toContain("list names in");
  });

  it("sums up the place you pick", async () => {
    await mountDialog();

    const select = document.querySelector<HTMLSelectElement>("select")!;
    select.value = "environment:env_prod";
    select.dispatchEvent(new Event("change"));
    await settle();

    expect(summary()).toContain("payments/prod");
  });

  it("refuses custom days past what the role allows", async () => {
    await mountDialog();

    const custom = document.querySelectorAll<HTMLButtonElement>(
      '[data-value="custom"]',
    );
    custom[custom.length - 1]!.click();
    await settle();
    const days = document.querySelector<HTMLInputElement>(
      'input[type="number"]',
    )!;
    days.value = "500";
    days.dispatchEvent(new Event("input"));
    button("Create token")!.click();
    await settle();

    expect(document.body.textContent).toContain(
      "Your role allows at most 60 days.",
    );
    expect(tokensApi.createPersonalToken).not.toHaveBeenCalled();
  });

  it("titles the dialog for an audit token", async () => {
    await mountDialog(true);

    expect(
      document.querySelector('[role="dialog"]')?.getAttribute("aria-label"),
    ).toBe("New audit token");
  });

  it("asks no place for an audit token", async () => {
    await mountDialog(true);

    expect(
      document.querySelector('[data-testid="personal-token-dialog"]'),
    ).toBeInstanceOf(HTMLElement);
    expect(document.querySelector("select")).toBeNull();
  });

  it("shows why an audit token could not be made", async () => {
    vi.mocked(tokensApi.createPersonalToken).mockRejectedValue(
      new Error("server down"),
    );
    await mountDialog(true);

    button("Create token")!.click();
    await settle();

    expect(document.body.textContent).toContain("server down");
  });
});
