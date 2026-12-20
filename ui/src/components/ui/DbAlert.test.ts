import { createApp, h, type Component } from "vue";
import { CheckIcon } from "~/assets/icons";
import { afterEach, describe, expect, it } from "vitest";
import DbAlert from "./DbAlert.vue";

let app: ReturnType<typeof createApp> | null = null;

function mountAlert(props: Record<string, unknown>, body: string): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp(() => h(DbAlert, props, () => body));
  app.mount(host);
  return host.firstElementChild as HTMLElement;
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("DbAlert", () => {
  it("shows an icon, a title and the description below it", () => {
    const alert = mountAlert(
      { tone: "info", title: "Values stay in Secrets." },
      "Open Secrets to see them.",
    );

    expect(alert.querySelector("svg")).not.toBeNull();
    expect(alert.querySelector("p")?.textContent?.trim()).toBe(
      "Values stay in Secrets.",
    );
    expect(alert.textContent).toContain("Open Secrets to see them.");
  });

  it("stays a plain line without a title", () => {
    const alert = mountAlert({}, "Could not load.");

    expect(alert.querySelector("svg")).toBeNull();
    expect(alert.textContent?.trim()).toBe("Could not load.");
  });

  it.each([
    ["an error", "alert", {}],
    ["an info", "note", { tone: "info" }],
    ["a success", "status", { tone: "success" }],
    ["a warn", "note", { tone: "warn" }],
  ])("gives %s alert the %s role", (_tone, role, props) => {
    expect(mountAlert(props, "Body.").getAttribute("role")).toBe(role);
  });

  it("shows a check for a success note", () => {
    const check = iconMarkup(CheckIcon);
    const alert = mountAlert({ tone: "success", title: "Saved." }, "Done.");
    expect(alert.querySelector("svg")?.innerHTML).toBe(check);
  });
});

/** Only the svg's inside: the alert puts its own classes on the svg itself. */
function iconMarkup(icon: Component): string {
  const host = document.createElement("div");
  const iconApp = createApp(() => h(icon));
  iconApp.mount(host);
  const markup = host.querySelector("svg")!.innerHTML;
  iconApp.unmount();
  return markup;
}
