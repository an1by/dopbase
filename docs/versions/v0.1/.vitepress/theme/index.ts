import "@fontsource-variable/fira-code";
import DefaultTheme from "vitepress/theme";
import { h } from "vue";
import HomeTerminal from "./components/HomeTerminal.vue";
import ImageViewer from "./components/ImageViewer.vue";
import TableViewer from "./components/TableViewer.vue";
import VersionBanner from "../../../../.vitepress/theme/components/VersionBanner.vue";
import "./custom.css";

export default {
  extends: DefaultTheme,
  Layout() {
    return h(DefaultTheme.Layout, null, {
      "home-hero-image": () => h(HomeTerminal),
      "layout-top": () =>
        h(VersionBanner, {
          version: "0.1",
          latestUrl: "https://docs.dopbase.com",
        }),
    });
  },
  enhanceApp({ app }) {
    app.component("HomeTerminal", HomeTerminal);
    app.component("ImageViewer", ImageViewer);
    app.component("TableViewer", TableViewer);
  },
};
