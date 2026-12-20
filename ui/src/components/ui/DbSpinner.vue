<script setup lang="ts">
import { computed, useAttrs } from "vue";

/**
 * DbSpinner — small indeterminate spinner for loading states. It takes the
 * colour of its text. A `class` from the caller sets the size; without one
 * it is 20px.
 */
defineOptions({ inheritAttrs: false });

const attrs = useAttrs();
// Two sizes on one element tie, and the stylesheet's order, not the caller,
// picks the winner. So the default size steps aside for the caller's class.
const sizeClass = computed(() => (attrs.class ? undefined : "h-5 w-5"));
</script>

<template>
  <svg
    v-bind="attrs"
    :class="['animate-spin', sizeClass]"
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true">
    <circle
      class="opacity-25"
      cx="12"
      cy="12"
      r="10"
      stroke="currentColor"
      stroke-width="4" />
    <path
      class="opacity-75"
      fill="currentColor"
      d="M4 12a8 8 0 0 1 8-8V0C5.373 0 0 5.373 0 12h4z" />
  </svg>
</template>
