/* eslint-disable vue/one-component-per-file */
import { createApp, h, nextTick, reactive } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import NameDialog from "./NameDialog.vue";
import { ApiError } from "~/services/http.client";

const mountedApps: Array<ReturnType<typeof createApp>> = [];

async function waitForFocus(): Promise<void> {
  await nextTick();
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

afterEach(() => {
  for (const app of mountedApps.splice(0)) app.unmount();
  document.body.innerHTML = "";
});

describe("NameDialog", () => {
  function mountClosed(state: { open: boolean; initialName: string }): void {
    const host = document.createElement("div");
    document.body.append(host);
    const app = createApp({
      render: () =>
        h(NameDialog, {
          open: state.open,
          initialName: state.initialName,
          title: "New project",
          label: "Project name",
          action: vi.fn(async () => undefined),
        }),
    });
    mountedApps.push(app);
    app.mount(host);
  }

  function nameInput(): HTMLInputElement | null {
    return document.body.querySelector<HTMLInputElement>(
      'input[name="resource-name"]',
    );
  }

  it("focuses the name input whenever the dialog opens", async () => {
    const state = reactive({ open: false, initialName: "" });
    mountClosed(state);

    state.open = true;
    await waitForFocus();
    expect(document.activeElement).toBe(nameInput());

    state.open = false;
    await nextTick();
    state.open = true;
    await waitForFocus();
    expect(document.activeElement).toBe(nameInput());
  });

  it("fills in the name it is given each time it opens", async () => {
    const state = reactive({ open: false, initialName: "" });
    mountClosed(state);
    state.open = true;
    await nextTick();

    state.open = false;
    await nextTick();
    state.initialName = "payments";
    state.open = true;
    await nextTick();
    await nextTick();
    expect(nameInput()?.value).toBe("payments");
  });

  async function openWith(action: (name: string) => Promise<void>) {
    const onClose = vi.fn();
    const onSuccess = vi.fn();
    const state = reactive({ open: false });
    const host = document.createElement("div");
    document.body.append(host);
    const app = createApp({
      render: () =>
        h(NameDialog, {
          open: state.open,
          title: "Rename",
          label: "Name",
          initialName: "payments",
          action,
          onClose,
          onSuccess,
        }),
    });
    mountedApps.push(app);
    app.mount(host);
    state.open = true;
    await nextTick();
    const input = document.body.querySelector<HTMLInputElement>(
      'input[name="resource-name"]',
    )!;
    const submit = async (value: string) => {
      input.value = value;
      input.dispatchEvent(new Event("input"));
      document.body
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve));
      await nextTick();
    };
    return { onClose, onSuccess, submit };
  }

  it("asks for a name before running the action", async () => {
    const action = vi.fn(async () => undefined);
    const { submit } = await openWith(action);

    await submit("   ");

    expect(action).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Enter a name.");
  });

  it("runs the action with the trimmed name, then closes", async () => {
    const action = vi.fn(async () => undefined);
    const { submit, onClose, onSuccess } = await openWith(action);

    await submit(" billing ");

    expect(action).toHaveBeenCalledWith("billing");
    expect(onSuccess).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each([
    [new ApiError(409, { CONFLICT: "Taken." }), "This name is already taken."],
    [new ApiError(500, { INTERNAL: "Oops." }), "The operation failed."],
    [new Error("network"), "The operation failed."],
  ])("maps a failure to a field message", async (cause, message) => {
    const { submit, onClose } = await openWith(async () => {
      throw cause;
    });

    await submit("billing");

    expect(document.body.textContent).toContain(message);
    expect(onClose).not.toHaveBeenCalled();
  });

  // The server checks both names with one slug rule (app/src/utils/slug.rs).
  it.each(["ENVIRONMENT_NAME_INVALID", "PROJECT_NAME_INVALID"])(
    "states the server's name rule for %s",
    async (code) => {
      const { submit } = await openWith(async () => {
        throw new ApiError(400, { [code]: "Bad." });
      });

      await submit("My_Project");

      const message = document.body.textContent ?? "";
      expect(message).toContain(
        "lowercase letters, numbers and single hyphens",
      );
      expect(message).toContain("starting with a letter");
      expect(message).toContain("63 characters");
    },
  );

  it("closes from Cancel", async () => {
    const { onClose } = await openWith(vi.fn(async () => undefined));

    Array.from(document.body.querySelectorAll("button"))
      .find((button) => button.textContent?.trim() === "Cancel")!
      .click();

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape", async () => {
    const { onClose } = await openWith(vi.fn(async () => undefined));

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
