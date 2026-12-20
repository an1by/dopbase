<script setup lang="ts">
// Shown at the top of an older docs version. The theme of each version under
// docs/versions/ renders it; the latest docs don't.
import { computed } from "vue";
import { useData, useRoute } from "vitepress";

const props = defineProps<{ version: string; latestUrl: string }>();
const { site } = useData();
const route = useRoute();

// The same page in the latest docs: drop this build's base from the path.
const latestPage = computed(() => {
  const base = site.value.base;
  const path = route.path.startsWith(base)
    ? route.path.slice(base.length)
    : route.path.replace(/^\//, "");
  return `${props.latestUrl}/${path.replace(/\.html$/, "")}`;
});
</script>

<template>
  <aside class="version-banner" aria-label="Documentation version">
    <p>
      These docs are for Dopbase {{ version }}, an older version.
      <a :href="latestPage">Read the latest docs</a>
    </p>
  </aside>
</template>

<style>
.version-banner {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: var(--vp-z-index-layout-top);
  display: flex;
  align-items: center;
  justify-content: center;
  height: var(--vp-layout-top-height);
  padding: 0 16px;
  /* --vp-c-warning-soft is translucent; laying it over the page background
     keeps the tint but stops content showing through the fixed banner. */
  background:
    linear-gradient(var(--vp-c-warning-soft), var(--vp-c-warning-soft)),
    var(--vp-c-bg);
  border-bottom: 1px solid var(--vp-c-divider);
  color: var(--vp-c-text-1);
  font-size: 14px;
  line-height: 1.4;
  text-align: center;
}

.version-banner p {
  margin: 0;
}

.version-banner a {
  margin-left: 4px;
  color: var(--vp-c-brand-1);
  font-weight: 600;
  text-decoration: underline;
}
</style>
