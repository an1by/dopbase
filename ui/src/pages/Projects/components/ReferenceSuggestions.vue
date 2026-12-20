<script setup lang="ts">
import { computed } from "vue";

/**
 * ReferenceSuggestions — the keys offered after `${` in the Value field and
 * the `.env` editor. The field that owns it keeps the focus and handles the
 * arrow keys, Enter and Escape; this list only shows the choices and takes
 * a click. Presentation-only.
 */
const props = defineProps<{
  /** Element id, which the field names in `aria-controls`. */
  id: string;
  keys: readonly string[];
  /** Index of the highlighted key. */
  active: number;
  environmentName: string;
}>();

const emit = defineEmits<{ pick: [key: string]; hover: [index: number] }>();

/** What Enter would insert. */
const inserts = computed(() => `\${${props.keys[props.active] ?? ""}}`);
</script>

<template>
  <div
    class="flex w-full max-w-sm flex-col rounded-card border border-line bg-panel p-1 shadow-xl"
    data-testid="reference-suggestions">
    <p class="px-2.5 pb-1 pt-1.5 text-xs font-semibold text-ink-muted">
      Secrets in <span class="font-mono">{{ environmentName }}</span>
    </p>
    <div :id="id" role="listbox" :aria-label="`Secrets in ${environmentName}`">
      <div
        v-for="(key, index) in keys"
        :id="`${id}-${index}`"
        :key="key"
        role="option"
        :aria-selected="index === active"
        class="cursor-pointer truncate rounded-control px-2.5 py-1.5 font-mono text-[13px] text-ink-strong"
        :class="index === active ? 'bg-raised' : ''"
        @mousedown.prevent
        @mousemove="emit('hover', index)"
        @click="emit('pick', key)">
        {{ key }}
      </div>
    </div>
    <p
      class="mt-1 border-t border-line-soft px-2.5 pb-1 pt-1.5 text-xs text-ink-muted">
      Enter inserts
      <span class="font-mono">{{ inserts }}</span
      >. Keys come from this environment.
    </p>
  </div>
</template>
