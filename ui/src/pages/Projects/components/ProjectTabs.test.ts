/* eslint-disable vue/one-component-per-file */
import { createApp, defineComponent, h, type App } from "vue";
import { afterEach, describe, expect, it } from "vitest";
import ProjectTabs from "./ProjectTabs.vue";

let app: App | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("ProjectTabs", () => {
  it("links every tab and marks the open one", () => {
    const host = document.createElement("div");
    document.body.append(host);
    app = createApp(ProjectTabs, {
      tabs: [
        { key: "secrets", label: "Secrets", to: { name: "environment" } },
        { key: "access", label: "Access", to: { name: "project-access" } },
      ],
      active: "access",
    });
    app.component(
      "RouterLink",
      defineComponent({
        props: { to: { type: Object, required: true } },
        setup(props, { slots, attrs }) {
          return () =>
            h(
              "a",
              { ...attrs, href: "#", "data-to": JSON.stringify(props.to) },
              slots.default?.(),
            );
        },
      }),
    );
    app.mount(host);

    const links = host.querySelectorAll("a");
    expect(
      Array.from(links, (link) => [
        link.textContent?.trim(),
        link.getAttribute("data-to"),
      ]),
    ).toEqual([
      ["Secrets", JSON.stringify({ name: "environment" })],
      ["Access", JSON.stringify({ name: "project-access" })],
    ]);
    expect(host.querySelector('[aria-current="page"]')?.textContent).toContain(
      "Access",
    );
    expect(links[0]?.getAttribute("aria-current")).toBeNull();
  });
});
