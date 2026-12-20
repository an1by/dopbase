/* eslint-disable vue/one-component-per-file */
import { createApp, defineComponent, h, nextTick } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("~/layouts", async () => {
  const { defineComponent: define, h: render } = await import("vue");
  const shell = define({
    setup(_, { slots }) {
      return () => render("div", slots.default?.());
    },
  });
  return { FocusLayout: shell, AuthLayout: shell };
});

import Page from "./NotFound.page.vue";

let app: ReturnType<typeof createApp> | null = null;

async function mountPage(): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(Page) });
  app.component(
    "RouterLink",
    defineComponent({
      props: { to: { type: [String, Object], required: true } },
      setup(props, { slots }) {
        return () =>
          h("a", { "data-to": JSON.stringify(props.to) }, slots.default?.());
      },
    }),
  );

  app.mount(host);
  await nextTick();
  return host;
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("NotFound page", () => {
  it("links back to projects", async () => {
    const host = await mountPage();
    expect(host.querySelector("a")?.dataset.to).toBe('"/projects"');
  });
});
