import { createApp, h, nextTick } from "vue";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import * as bootstrapApi from "~/services/bootstrap.api";
import * as backupsApi from "~/services/backups.api";
import { settle } from "~/tests/people";

const { controller, state, router } = await vi.hoisted(async () => {
  const { ref } = await import("vue");
  return {
    state: { real: false },
    router: { push: vi.fn(), replace: vi.fn() },
    controller: {
      mode: ref<"setup" | "restore">("setup"),
      step: ref<"account" | "recovery">("account"),
      setupToken: ref(""),
      tokenFromLink: ref(false),
      email: ref(""),
      password: ref(""),
      confirmPassword: ref(""),
      strength: ref<"empty" | "short" | "weak" | "fair" | "strong">("empty"),
      strengthLabel: ref(""),
      fieldErrors: ref<Record<string, string | undefined>>({}),
      formError: ref<string | null>(null),
      submitting: ref(false),
      submit: vi.fn(),
      selectedFile: ref<File | null>(null),
      masterKeyFile: ref<File | null>(null),
      masterKeyHex: ref(""),
      restoring: ref(false),
      restoreError: ref<string | null>(null),
      onFileSelected: vi.fn(),
      onMasterKeyFileSelected: vi.fn(),
      submitRestore: vi.fn(),
      masterKey: ref<string | null>(null),
      keyLoading: ref(false),
      keyError: ref<string | null>(null),
      keyRevealed: ref(false),
      keyCopied: ref(false),
      kitDownloaded: ref(false),
      kitStored: ref(false),
      shownKey: ref(""),
      canContinue: ref(false),
      loadRecoveryKey: vi.fn(),
      copyKey: vi.fn(),
      downloadKit: vi.fn(),
      finish: vi.fn(),
    },
  };
});

vi.mock("./Setup.controller", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./Setup.controller")>();
  return {
    ...actual,
    useSetupController: () =>
      state.real ? actual.useSetupController() : controller,
  };
});
vi.mock("vue-router", () => ({
  useRouter: () => router,
  useRoute: () => ({ query: {} }),
}));
vi.mock("~/services/bootstrap.api");
vi.mock("~/services/backups.api");
vi.mock("~/services/auth.api");

import SetupPage from "./Setup.page.vue";

let app: ReturnType<typeof createApp> | null = null;

function mount(): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(SetupPage) });
  app.mount(host);
  return host;
}

const byId = (host: HTMLElement, id: string) =>
  host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const byName = (host: HTMLElement, name: string) =>
  host.querySelector<HTMLInputElement>(`input[name="${name}"]`);
const button = (host: HTMLElement, text: string) =>
  [...host.querySelectorAll<HTMLButtonElement>("button")].find((element) =>
    element.textContent?.trim().startsWith(text),
  );
function typeInto(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event("input"));
}
function pick(input: HTMLInputElement, file: File | null): void {
  Object.defineProperty(input, "files", {
    value: file ? [file] : [],
    configurable: true,
  });
  input.dispatchEvent(new Event("change"));
}
const backupPicker = (host: HTMLElement) =>
  host.querySelector<HTMLInputElement>('input[type="file"][accept=".dop"]')!;
const keyPicker = (host: HTMLElement) =>
  host.querySelector<HTMLInputElement>('input[type="file"]:not([accept])')!;
function submitForm(host: HTMLElement, id: string): void {
  byId(host, id)!.dispatchEvent(new Event("submit", { cancelable: true }));
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  controller.mode.value = "setup";
  controller.step.value = "account";
  controller.setupToken.value = "";
  controller.tokenFromLink.value = false;
  controller.fieldErrors.value = {};
  controller.strength.value = "empty";
  controller.strengthLabel.value = "";
  controller.formError.value = null;
  controller.restoreError.value = null;
  controller.selectedFile.value = null;
  controller.masterKeyFile.value = null;
  controller.masterKeyHex.value = "";
  controller.masterKey.value = null;
  controller.keyLoading.value = false;
  controller.keyError.value = null;
  controller.keyRevealed.value = false;
  controller.keyCopied.value = false;
  controller.kitDownloaded.value = false;
  controller.kitStored.value = false;
  controller.shownKey.value = "";
  controller.canContinue.value = false;
  vi.clearAllMocks();
});

describe("Setup page", () => {
  it("puts its own steps in the aside instead of the headline", () => {
    const host = mount();
    expect(byId(host, "auth-headline")).toBeNull();
    expect(host.querySelector('ol[aria-label="Setup steps"]')).not.toBeNull();
  });

  it.each([
    { step: "account" as const, current: 0 },
    { step: "recovery" as const, current: 1 },
  ])(
    "marks step $current as current on the $step step",
    ({ step, current }) => {
      controller.step.value = step;
      const host = mount();
      const steps = [
        ...host.querySelectorAll('ol[aria-label="Setup steps"] > li'),
      ];
      expect(
        steps.findIndex((item) => item.getAttribute("aria-current") === "step"),
      ).toBe(current);
    },
  );

  it("binds every setup field to the controller", () => {
    const host = mount();
    typeInto(byName(host, "setupToken")!, "setup_abc");
    typeInto(byName(host, "email")!, "root@dopbase.com");
    typeInto(byName(host, "password")!, "long-password-1");
    typeInto(byName(host, "confirmPassword")!, "long-password-2");
    expect(controller.setupToken.value).toBe("setup_abc");
    expect(controller.email.value).toBe("root@dopbase.com");
    expect(controller.password.value).toBe("long-password-1");
    expect(controller.confirmPassword.value).toBe("long-password-2");
  });

  it("submits the setup form through the controller", () => {
    const host = mount();
    submitForm(host, "setup-form");
    expect(controller.submit).toHaveBeenCalledTimes(1);
  });

  it.each([
    { strength: "empty" as const, shown: false },
    { strength: "fair" as const, shown: true },
  ])(
    "shows the strength meter only once a password is typed ($strength)",
    ({ strength, shown }) => {
      controller.strength.value = strength;
      controller.strengthLabel.value = "Fair";
      const host = mount();
      expect(byId(host, "password-strength") !== null).toBe(shown);
    },
  );

  it("shows why the setup failed", () => {
    controller.formError.value = "The setup token is wrong.";
    const host = mount();
    expect(byId(host, "setup-form")!.textContent).toContain(
      "The setup token is wrong.",
    );
  });

  it.each([
    { tokenFromLink: false, asked: true },
    { tokenFromLink: true, asked: false },
  ])(
    "asks for the setup token only without one from the link (from link: $tokenFromLink)",
    ({ tokenFromLink, asked }) => {
      controller.tokenFromLink.value = tokenFromLink;
      const host = mount();
      expect(byName(host, "setupToken") !== null).toBe(asked);
    },
  );

  it("asks for the setup token again when the restore refused the one from the link", () => {
    controller.mode.value = "restore";
    controller.tokenFromLink.value = true;
    controller.fieldErrors.value = {
      setupToken: "The setup token is invalid or already used.",
    };
    const host = mount();
    const form = byId(host, "restore-form")!;
    const token = form.querySelector<HTMLInputElement>(
      'input[name="setupToken"]',
    );
    expect(token).not.toBeNull();
    expect(token!.getAttribute("aria-invalid")).toBe("true");
  });

  it("switches to the restore form from the mode picker", async () => {
    const host = mount();
    host
      .querySelector<HTMLButtonElement>('[role="radio"][aria-checked="false"]')!
      .click();
    await nextTick();
    expect(controller.mode.value).toBe("restore");
    expect(byId(host, "restore-form")).not.toBeNull();
  });

  describe("restore form", () => {
    beforeEach(() => {
      controller.mode.value = "restore";
    });

    it("hands the chosen backup to the controller", () => {
      const host = mount();
      const backup = new File(["x"], "vault.dop");
      pick(backupPicker(host), backup);
      expect(controller.onFileSelected).toHaveBeenCalledWith(backup);
    });

    it("tells the controller when the key picker is emptied", () => {
      const host = mount();
      pick(keyPicker(host), null);
      expect(controller.onMasterKeyFileSelected).toHaveBeenCalledWith(null);
    });

    it("binds the typed master key", () => {
      const host = mount();
      typeInto(byName(host, "masterKeyHex")!, "ab12");
      expect(controller.masterKeyHex.value).toBe("ab12");
    });

    it("binds the setup token", () => {
      const host = mount();
      typeInto(byName(host, "setupToken")!, "setup_1");
      expect(controller.setupToken.value).toBe("setup_1");
    });

    it("submits the restore form through the controller", () => {
      const host = mount();
      submitForm(host, "restore-form");
      expect(controller.submitRestore).toHaveBeenCalledTimes(1);
    });

    it("names the chosen backup on the picker", () => {
      controller.selectedFile.value = new File(["x"], "vault.dop");
      const host = mount();
      expect(byId(host, "restore-form")!.textContent).toContain("vault.dop");
    });

    it("shows why the restore failed", () => {
      controller.restoreError.value = "That backup is damaged.";
      const host = mount();
      expect(byId(host, "restore-form")!.textContent).toContain(
        "That backup is damaged.",
      );
    });

    it("removes a chosen key file", async () => {
      controller.masterKeyFile.value = new File(["k"], "master.key");
      const host = mount();

      host
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Remove key file"]',
        )!
        .click();
      await nextTick();
      expect(controller.onMasterKeyFileSelected).toHaveBeenCalledWith(null);
    });

    it.each([
      { control: "Choose a .dop backup", picker: backupPicker },
      { control: "Use a master.key file", picker: keyPicker },
    ])("opens its own file picker from $control", ({ control, picker }) => {
      const host = mount();
      const opened: HTMLInputElement[] = [];
      const click = vi
        .spyOn(HTMLInputElement.prototype, "click")
        .mockImplementation(function (this: HTMLInputElement) {
          opened.push(this);
        });
      onTestFinished(() => click.mockRestore());
      button(host, control)!.click();
      expect(opened).toEqual([picker(host)]);
    });
  });

  describe("recovery kit", () => {
    beforeEach(() => {
      controller.step.value = "recovery";
      controller.masterKey.value = "ab".repeat(32);
    });

    it("reveals the key", () => {
      const host = mount();
      host
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Show master key"]',
        )!
        .click();
      expect(controller.keyRevealed.value).toBe(true);
    });

    it("copies the key", () => {
      const host = mount();
      host
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Copy master key"]',
        )!
        .click();
      expect(controller.copyKey).toHaveBeenCalledTimes(1);
    });

    it("downloads the kit", () => {
      const host = mount();
      byId(host, "download-kit")!.click();
      expect(controller.downloadKit).toHaveBeenCalledTimes(1);
    });

    it("records that the kit is stored", () => {
      const host = mount();
      const stored = host.querySelector<HTMLInputElement>(
        'input[type="checkbox"]',
      )!;
      stored.checked = true;
      stored.dispatchEvent(new Event("change"));
      expect(controller.kitStored.value).toBe(true);
    });

    it("continues once the controller allows it", () => {
      controller.canContinue.value = true;
      const host = mount();
      byId(host, "setup-continue")!.click();
      expect(controller.finish).toHaveBeenCalledTimes(1);
    });

    it("keeps Continue off until the controller allows it", () => {
      const host = mount();
      const next = byId(host, "setup-continue") as HTMLButtonElement;
      expect(next.disabled).toBe(true);
    });

    it("says the key is shown", () => {
      controller.keyRevealed.value = true;
      const host = mount();
      const toggle = host.querySelector('button[aria-label="Hide master key"]');
      expect(toggle?.getAttribute("aria-pressed")).toBe("true");
    });

    it("says the key was copied", () => {
      controller.keyCopied.value = true;
      const host = mount();
      expect(
        host.querySelector('button[aria-label="Master key copied"]'),
      ).not.toBeNull();
    });

    it("says the kit was downloaded", () => {
      controller.kitDownloaded.value = true;
      const host = mount();
      expect(byId(host, "download-kit")?.textContent).toContain("Downloaded");
    });

    it("shows a placeholder instead of the key while the key loads", () => {
      controller.keyLoading.value = true;
      const host = mount();
      expect(byId(host, "master-key")).toBeNull();
      expect(
        byId(host, "recovery-kit")!.querySelector(".animate-pulse"),
      ).not.toBeNull();
    });
  });

  describe("when the key can't be read", () => {
    beforeEach(() => {
      controller.step.value = "recovery";
      controller.keyError.value = "Could not read the master key.";
    });

    it("lets root try again", () => {
      const host = mount();
      button(host, "Try again")!.click();
      expect(controller.loadRecoveryKey).toHaveBeenCalledTimes(1);
    });

    it("lets root skip the kit", () => {
      const host = mount();
      button(host, "Skip for now")!.click();
      expect(controller.finish).toHaveBeenCalledTimes(1);
    });
  });
});

describe("Setup page with the real controller", () => {
  beforeEach(() => {
    state.real = true;
    vi.mocked(bootstrapApi.bootstrapAdmin).mockResolvedValue({
      adminId: "usr_1",
      email: "root@dopbase.com",
      csrfToken: "csrf_1",
    });
    vi.mocked(backupsApi.downloadMasterKeyBlob).mockResolvedValue(
      new Blob([new Uint8Array(32).fill(0xab)]),
    );
  });
  afterEach(() => {
    state.real = false;
    vi.mocked(bootstrapApi.bootstrapAdmin).mockReset();
    vi.mocked(backupsApi.downloadMasterKeyBlob).mockReset();
  });

  async function createRoot(): Promise<HTMLElement> {
    const host = mount();
    typeInto(byName(host, "setupToken")!, "setup_abc");
    typeInto(byName(host, "email")!, " Root@Dopbase.com ");
    typeInto(byName(host, "password")!, "long-password-1");
    typeInto(byName(host, "confirmPassword")!, "long-password-1");
    submitForm(host, "setup-form");
    await settle();
    await settle();
    return host;
  }

  it("sends the typed account to the server", async () => {
    await createRoot();
    expect(bootstrapApi.bootstrapAdmin).toHaveBeenCalledWith({
      setupToken: "setup_abc",
      email: "root@dopbase.com",
      password: "long-password-1",
    });
  });

  it("moves on to the recovery kit with the key hidden", async () => {
    const host = await createRoot();
    expect(byId(host, "setup-form")).toBeNull();
    expect(byId(host, "master-key")!.textContent!.trim()).toBe(
      Array(8).fill("••••••••").join("-"),
    );
  });

  it("opens the console once root says the kit is stored", async () => {
    const host = await createRoot();
    const stored = host.querySelector<HTMLInputElement>(
      'input[type="checkbox"]',
    )!;
    stored.checked = true;
    stored.dispatchEvent(new Event("change"));
    await nextTick();
    byId(host, "setup-continue")!.click();
    await settle();
    expect(router.push).toHaveBeenCalledWith({ name: "projects" });
  });

  it("restores a backup and sends root to sign in", async () => {
    vi.mocked(bootstrapApi.bootstrapRestore).mockResolvedValueOnce({
      message: "Backup restored successfully.",
      restored: true,
      key: "vault.dop",
      size: 1,
    });
    vi.mocked(bootstrapApi.fetchBootstrapStatus).mockResolvedValueOnce({
      state: "ready",
    });
    const host = mount();
    host
      .querySelector<HTMLButtonElement>('[role="radio"][aria-checked="false"]')!
      .click();
    await nextTick();
    const backup = new File(["x"], "vault.dop");
    pick(backupPicker(host), backup);
    typeInto(byName(host, "setupToken")!, "setup_1");
    await nextTick();
    submitForm(host, "restore-form");
    await settle();
    expect(bootstrapApi.bootstrapRestore).toHaveBeenCalledWith(
      backup,
      "setup_1",
    );
    expect(router.push).toHaveBeenCalledWith({
      name: "login",
      query: { notice: "backup-restored" },
    });
  });
});
