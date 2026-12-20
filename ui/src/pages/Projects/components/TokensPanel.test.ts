import { createApp, h, nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as tokensApi from "~/services/tokens.api";
import type { RunnerToken } from "~/services/tokens.api";
import { ApiError } from "~/services/http.client";
import { useReauthentication } from "~/composable";
import { installQueryLayer } from "~/tests/pinia";
import { settle } from "~/tests/people";
import { copyText } from "~/utils/clipboard";
import TokensPanel from "./TokensPanel.vue";

vi.mock("~/services/tokens.api");
vi.mock("~/services/auth.api");
vi.mock("~/utils/clipboard", () => ({ copyText: vi.fn(async () => true) }));

// Three days before the token below expires.
const NOW = new Date("2026-09-30T00:00:00Z");

const token: RunnerToken = {
  id: "tok_1",
  environmentId: "env_1",
  name: "deploy-prod",
  createdAt: "2026-09-23T00:00:00Z",
  expiresAt: "2026-10-03T00:00:00Z",
  lastUsedAt: null,
  revokedAt: null,
};

let app: ReturnType<typeof createApp> | null = null;
let onActivity = vi.fn();

function mountPanel(): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  onActivity = vi.fn();
  app = createApp({
    render: () =>
      h(TokensPanel, {
        environmentId: "env_1",
        environmentName: "prod",
        projectName: "payments",
        protected: true,
        onActivity,
      }),
  });
  installQueryLayer(app);
  app.mount(host);
  return host;
}

/** Mounts with these tokens and waits until their table shows. */
async function mountWith(tokens: RunnerToken[]): Promise<HTMLElement> {
  vi.mocked(tokensApi.listTokens).mockResolvedValue(tokens);
  const host = mountPanel();
  await vi.waitFor(() =>
    expect(host.querySelector('[data-testid="tokens-table"]')).not.toBeNull(),
  );
  return host;
}

function button(text: string): HTMLButtonElement | undefined {
  return Array.from(document.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === text,
  );
}

function type(selector: string, value: string): void {
  const input = document.querySelector<HTMLInputElement>(selector)!;
  input.value = value;
  input.dispatchEvent(new Event("input"));
}

async function openMenu(): Promise<HTMLElement[]> {
  document
    .querySelector<HTMLButtonElement>(
      'button[aria-label="Actions for deploy-prod"]',
    )!
    .click();
  await nextTick();
  return Array.from(
    document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  );
}

async function openMenuItem(item: string): Promise<void> {
  const items = await openMenu();
  items.find((candidate) => candidate.textContent?.trim() === item)!.click();
  await nextTick();
}

async function openCreate(): Promise<void> {
  button("New runner token")!.click();
  await nextTick();
}

function submitCreate(): void {
  document.querySelector<HTMLFormElement>("#new-runner-token")!.requestSubmit();
}

async function chooseCustomExpiry(): Promise<void> {
  document
    .querySelector<HTMLButtonElement>('[role="radio"][data-value="custom"]')!
    .click();
  await nextTick();
}

function summary(): string {
  return (
    document
      .querySelector('[data-testid="token-summary"]')
      ?.textContent?.trim() ?? ""
  );
}

function createsToken(created: RunnerToken = token, plaintext = "dbs_x"): void {
  vi.mocked(tokensApi.createToken).mockResolvedValue({
    token: created,
    plaintextToken: plaintext,
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  useReauthentication().dismiss();
  vi.mocked(tokensApi.listTokens).mockResolvedValue([]);
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("TokensPanel", () => {
  it("marks an expiry in its last week as a warning", async () => {
    const host = await mountWith([token]);

    const cell = Array.from(host.querySelectorAll("td")).find((candidate) =>
      candidate.textContent?.includes("Expires in 3 days"),
    );
    expect(cell?.className).toContain("text-warn");
  });

  it("offers copy, activity and revoke for an active token", async () => {
    await mountWith([{ ...token, expiresAt: "2027-01-25T00:00:00Z" }]);

    const items = await openMenu();
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      "Copy name",
      "Activity",
      "Revoke token",
    ]);

    items[1]!.click();
    expect(onActivity).toHaveBeenCalledOnce();
  });

  it("sums up what the named token can read, and until when", async () => {
    mountPanel();
    await openCreate();

    type('input[name="tokenName"]', "deploy-prod");
    await nextTick();

    expect(summary()).toMatch(/^deploy-prod .*payments \/ prod until \S/);
  });

  it("marks a protected environment in the create dialog", async () => {
    mountPanel();
    await openCreate();

    expect(
      document.querySelector<HTMLInputElement>('input[name="tokenEnvironment"]')
        ?.value,
    ).toBe("prod (protected)");
  });

  it("creates a token with the chosen expiry", async () => {
    createsToken();
    mountPanel();
    await openCreate();
    type('input[name="tokenName"]', "deploy-prod");
    document
      .querySelector<HTMLButtonElement>('[role="radio"][data-value="30d"]')!
      .click();

    submitCreate();

    await vi.waitFor(() =>
      expect(tokensApi.createToken).toHaveBeenCalledWith("env_1", {
        name: "deploy-prod",
        role: "runner",
        expiresIn: "30d",
      }),
    );
  });

  it("refuses a name an environment couldn't have", async () => {
    mountPanel();
    await openCreate();

    type('input[name="tokenName"]', "Deploy prod");
    submitCreate();
    await nextTick();

    expect(tokensApi.createToken).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain(
      "Use lowercase letters, numbers and single hyphens",
    );
  });

  it("puts the whole token in the usage lines", async () => {
    const plaintext = "dbs_0123456789abcdefghijklmnopqrstuvwxyz";
    createsToken(token, plaintext);
    mountPanel();
    await openCreate();

    submitCreate();

    await vi.waitFor(() =>
      expect(
        document.querySelector('[data-testid="token-usage"]')?.textContent,
      ).toContain(`export DOPBASE_TOKEN=${plaintext}`),
    );
  });
});

describe("TokensPanel states", () => {
  it("shows a skeleton while the tokens load", async () => {
    vi.mocked(tokensApi.listTokens).mockReturnValue(new Promise(() => {}));
    const host = mountPanel();
    await nextTick();

    expect(
      host.querySelector('[data-testid="tokens-skeleton"]'),
    ).not.toBeNull();
  });

  it("says the tokens failed to load", async () => {
    vi.mocked(tokensApi.listTokens).mockRejectedValue(new Error("down"));
    const host = mountPanel();

    await vi.waitFor(() =>
      expect(host.textContent).toContain("Could not load runner tokens."),
    );
    expect(host.querySelector('[data-testid="tokens-table"]')).toBeNull();
  });

  it("shows the empty state when there are no tokens", async () => {
    const host = mountPanel();

    await vi.waitFor(() =>
      expect(host.textContent).toContain("No runner tokens yet"),
    );
  });

  it("says when the filter matches no token", async () => {
    const host = await mountWith([token]);

    type('input[placeholder="Filter tokens"]', "zzz");
    await nextTick();

    expect(host.textContent).toContain("No tokens match “zzz”.");
  });

  it("filters the list by name", async () => {
    const host = await mountWith([
      token,
      { ...token, id: "tok_2", name: "build-ci" },
    ]);

    type('input[placeholder="Filter tokens"]', "dep");
    await nextTick();

    expect(
      Array.from(host.querySelectorAll('[data-testid="token-row"]'), (row) =>
        row.querySelector("p")?.textContent?.trim(),
      ),
    ).toEqual(["deploy-prod"]);
  });

  it("copies a token's name and says so in its row", async () => {
    const host = await mountWith([token]);

    await openMenuItem("Copy name");

    expect(copyText).toHaveBeenCalledWith("deploy-prod");
    await vi.waitFor(() =>
      expect(
        host.querySelector('[data-testid="token-row"]')?.textContent,
      ).toContain("Name copied"),
    );
  });

  it("offers no revoke on a revoked token", async () => {
    await mountWith([{ ...token, revokedAt: "2026-09-29T00:00:00Z" }]);

    const items = await openMenu();

    expect(items.map((item) => item.textContent?.trim())).toEqual([
      "Copy name",
      "Activity",
    ]);
  });

  async function typeNameAndRevoke(): Promise<void> {
    await openMenuItem("Revoke token");
    type('input[placeholder="deploy-prod"]', "deploy-prod");
    await nextTick();
    button("Revoke token")!.click();
  }

  it("revokes a token once its name is typed, then closes", async () => {
    vi.mocked(tokensApi.revokeToken).mockResolvedValue({
      ...token,
      revokedAt: "2026-09-30T00:00:00Z",
    });
    await mountWith([token]);

    await typeNameAndRevoke();

    await vi.waitFor(() =>
      expect(document.querySelector('[role="dialog"]')).toBeNull(),
    );
    expect(tokensApi.revokeToken).toHaveBeenCalledWith("tok_1");
  });

  it("says in the dialog when a revoke fails", async () => {
    vi.mocked(tokensApi.revokeToken).mockRejectedValue(new Error("no"));
    await mountWith([token]);

    await typeNameAndRevoke();

    await vi.waitFor(() =>
      expect(
        document.querySelector('[role="dialog"]')?.textContent ?? "",
      ).toContain("The token could not be revoked."),
    );
  });

  it("shows a failed revoke on the page", async () => {
    vi.mocked(tokensApi.revokeToken).mockRejectedValue(new Error("no"));
    const host = await mountWith([token]);
    await openMenuItem("Revoke token");
    type('input[placeholder="deploy-prod"]', "deploy-prod");
    await nextTick();

    button("Revoke token")!.click();

    await vi.waitFor(() =>
      expect(host.textContent).toContain("Could not revoke the token."),
    );
  });

  it("closes the revoke dialog from Cancel", async () => {
    await mountWith([token]);

    await openMenuItem("Revoke token");
    button("Cancel")!.click();
    await nextTick();

    expect(document.body.textContent).not.toContain("Apps using");
  });

  it("sums up a custom expiry with no amount yet without a date", async () => {
    mountPanel();
    await openCreate();

    await chooseCustomExpiry();

    expect(summary()).toMatch(/^This token .*payments \/ prod\.$/);
  });

  it("refuses a custom expiry that isn't a whole number", async () => {
    mountPanel();
    await openCreate();
    await chooseCustomExpiry();

    submitCreate();
    await nextTick();

    expect(tokensApi.createToken).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Enter a whole number");
  });

  it("creates a token with a custom expiry", async () => {
    createsToken();
    mountPanel();
    await openCreate();
    await chooseCustomExpiry();
    type('input[type="number"]', "12");
    await nextTick();

    submitCreate();

    await vi.waitFor(() =>
      expect(tokensApi.createToken).toHaveBeenCalledWith(
        "env_1",
        expect.objectContaining({ expiresIn: "12d" }),
      ),
    );
  });

  it("keeps the create dialog open when create fails", async () => {
    vi.mocked(tokensApi.createToken).mockRejectedValue(new Error("no"));
    mountPanel();
    await openCreate();

    submitCreate();

    await vi.waitFor(() =>
      expect(tokensApi.createToken).toHaveBeenCalledOnce(),
    );
    await settle();
    expect(document.querySelector("#new-runner-token")).not.toBeNull();
  });

  it("closes the create dialog from Cancel", async () => {
    mountPanel();
    await openCreate();

    button("Cancel")!.click();
    await nextTick();

    expect(document.querySelector("#new-runner-token")).toBeNull();
  });

  it("names a token that never expires in its one-time dialog", async () => {
    createsToken({ ...token, expiresAt: null });
    mountPanel();
    await openCreate();

    submitCreate();

    await vi.waitFor(() => {
      const label = Array.from(document.querySelectorAll("dt")).find(
        (candidate) => candidate.textContent?.trim() === "Expires",
      );
      expect(label?.nextElementSibling?.textContent?.trim()).toBe("Never");
    });
  });

  it("allows up to a year of hours in the custom expiry", async () => {
    mountPanel();
    await openCreate();
    await chooseCustomExpiry();

    const unit = document.querySelector<HTMLSelectElement>("select")!;
    unit.value = "h";
    unit.dispatchEvent(new Event("change"));
    await nextTick();

    expect(
      document.querySelector<HTMLInputElement>('input[type="number"]')!.max,
    ).toBe(String(365 * 24));
  });

  it("shows why a create failed inside the dialog", async () => {
    vi.mocked(tokensApi.createToken).mockRejectedValue(
      new ApiError(409, { TOKEN_NAME_TAKEN: "taken" }),
    );
    mountPanel();
    await openCreate();
    type('input[name="tokenName"]', "deploy-prod");

    submitCreate();

    await vi.waitFor(() =>
      expect(
        document.querySelector("#new-runner-token")?.textContent,
      ).toContain("A live token already has this name."),
    );
  });

  it("closes the create dialog from its X", async () => {
    mountPanel();
    await openCreate();

    document
      .querySelector<HTMLButtonElement>('button[aria-label="Close dialog"]')!
      .click();
    await nextTick();

    expect(document.querySelector("#new-runner-token")).toBeNull();
  });
});
