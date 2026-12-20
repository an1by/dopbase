import { createApp, h } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installQueryLayer } from "~/tests/pinia";
import * as accessApi from "~/services/access.api";
import { ApiError } from "~/services/http.client";
import {
  groupDetailFixture,
  groupSummaryFixture,
  settle,
  signInAs,
} from "~/tests/people";
import GroupDialog from "./GroupDialog.vue";

vi.mock("~/services/access.api", async (original) => ({
  ...(await original<typeof accessApi>()),
  createGroup: vi.fn(),
  updateGroup: vi.fn(),
}));

let app: ReturnType<typeof createApp> | null = null;

function mountDialog(
  editing: accessApi.Group | null = null,
  onSaved = vi.fn(),
  onClose = vi.fn(),
) {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({
    render: () => h(GroupDialog, { open: true, editing, onSaved, onClose }),
  });
  installQueryLayer(app);
  app.mount(host);
  return { onSaved, onClose };
}

const form = () =>
  document.querySelector<HTMLFormElement>('[data-testid="group-dialog"]')!;
const submitButton = () =>
  document.querySelector<HTMLButtonElement>(
    '[data-testid="group-dialog-submit"]',
  )!;
const nameInput = () =>
  document.querySelector<HTMLInputElement>('input[name="groupName"]')!;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("GroupDialog", () => {
  it("labels the submit button Create group for a new group", () => {
    signInAs(["groups.manage"]);
    mountDialog();

    expect(submitButton().textContent?.trim()).toBe("Create group");
  });

  it("labels the submit button Save for a rename", () => {
    signInAs(["groups.manage"]);
    mountDialog(groupSummaryFixture());

    expect(submitButton().textContent?.trim()).toBe("Save");
  });

  it("asks for a name before creating", async () => {
    signInAs(["groups.manage"]);
    const { onSaved } = mountDialog();

    form().dispatchEvent(new Event("submit"));
    await settle();
    expect(document.body.textContent).toContain("Enter a group name.");
    expect(accessApi.createGroup).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("closes on Cancel", () => {
    signInAs(["groups.manage"]);
    const { onClose } = mountDialog();

    Array.from(document.querySelectorAll("button"))
      .find((button) => button.textContent?.trim() === "Cancel")!
      .click();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renames a group and emits what was saved", async () => {
    const saved = groupDetailFixture();
    vi.mocked(accessApi.updateGroup).mockResolvedValue(saved);
    signInAs(["groups.manage"]);
    const { onSaved } = mountDialog(groupSummaryFixture());
    await settle();

    expect(nameInput().value).toBe("Backend");
    expect(document.body.textContent).toContain("Rename Backend");
    form().dispatchEvent(new Event("submit"));
    await settle();
    expect(onSaved).toHaveBeenCalledWith(saved);
  });

  it("shows the server's reason when saving fails", async () => {
    vi.mocked(accessApi.createGroup).mockRejectedValue(
      new ApiError(409, { GROUP_EXISTS: "That name is taken." }),
    );
    signInAs(["groups.manage"]);
    mountDialog();
    nameInput().value = "Backend";
    nameInput().dispatchEvent(new Event("input"));
    form().dispatchEvent(new Event("submit"));
    await settle();

    expect(document.body.textContent).toContain("That name is taken.");
  });
});
