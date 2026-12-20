<script setup lang="ts">
import { computed } from "vue";
import SecretFileChip from "./SecretFileChip.vue";
import { EyeIcon } from "~/assets/icons";
import { DbBadge, DbSwitch } from "~/components/ui";
import type { SecretFile, UnfilledReference } from "~/services/secrets.api";
import { lineCount } from "~/utils/file-secret";
import {
  referenceSegments,
  scanReferences,
  unfilledReason,
} from "~/utils/secret-references";

/**
 * RevealedValue — a revealed secret, shown where its dots were.
 *
 * The top line says what the value is (its length, or the file it came
 * from), counts down to when it hides, and holds the buttons from the
 * `actions` slot (copy, download). The value sits under it. A value on one
 * line stays on one line and scrolls sideways when it is longer than its
 * cell. A value with several lines, typed or from a text file, shows them
 * in a box that scrolls after {@link MAX_LINES}, so a long one never
 * stretches the page. A binary file has nothing readable to show, so it
 * says so. With `hideLabel`, the countdown is a button that hides the value
 * early. With `showReferences`, a "Show references" switch flips between
 * the value as stored (off) and the value filled in (on); filled in, each
 * reference the server reports in `unfilled` is marked, and a line says
 * why it stays as written.
 * Presentation-only.
 */
// Vue turns a boolean prop that is left out into `false`. The undefined
// default keeps "no switch" apart from "switch off".
const props = withDefaults(
  defineProps<{
    value: string;
    /** Set when the value was stored from a file. */
    file?: SecretFile | null;
    /** Time left before the value hides, e.g. `28s`. */
    countdown: string;
    /**
     * Names the countdown as a hide button, e.g. `Hide API_KEY`. Leave it out
     * where something else already hides the value.
     */
    hideLabel?: string;
    /**
     * Keys a `${KEY}` reference can name, while the server fills them in.
     * References to them are coloured. Null or left out: one colour.
     */
    referenceKeys?: ReadonlySet<string> | null;
    /** This secret's own key, which a reference can't resolve to. */
    selfKey?: string;
    /**
     * Whether `value` is shown filled in (true) or as stored (false). Set it
     * to show the "Show references" switch; leave it out for no switch.
     */
    showReferences?: boolean;
    /** Whether the filled-in value is on its way. */
    referencesLoading?: boolean;
    /** The references the server left in the filled-in value, and why. */
    unfilled?: readonly UnfilledReference[];
  }>(),
  {
    file: null,
    unfilled: () => [],
    hideLabel: undefined,
    referenceKeys: null,
    selfKey: undefined,
    showReferences: undefined,
  },
);

const emit = defineEmits<{
  hide: [];
  "update:showReferences": [on: boolean];
}>();

const MAX_LINES = 8;
const lines = computed(() => lineCount(props.value));

/** Whether the value goes in the box of lines, not on a single line. */
const multiline = computed(
  () => props.file?.encoding === "text" || props.value.includes("\n"),
);

/**
 * The value split into text and the references the server fills in, or
 * null when nothing is coloured. A file's content is never read for them.
 */
const segments = computed<Array<{
  text: string;
  kind: "text" | "reference" | "unfilled";
}> | null>(() => {
  if (props.file) return null;
  if (props.showReferences === true) {
    const parts = unfilled.value.length > 0 ? splitUnfilled(props.value) : [];
    return parts.length > 0 ? parts : null;
  }
  if (!props.referenceKeys) return null;
  const keys = new Set(props.referenceKeys);
  if (props.selfKey) keys.delete(props.selfKey);
  const parts = referenceSegments(props.value, keys);
  return parts.some((part) => part.kind === "reference") ? parts : null;
});

/**
 * References still in a filled-in value, and why. The server says which:
 * `${...}` text a fallback put there was filled in and isn't listed.
 */
const unfilled = computed(() =>
  props.showReferences === true && !props.file ? props.unfilled : [],
);

function splitUnfilled(text: string) {
  const left = new Set(unfilled.value.map((found) => found.reference));
  const parts: Array<{ text: string; kind: "text" | "unfilled" }> = [];
  let at = 0;
  for (const found of scanReferences(text)) {
    if (!left.has(found.raw)) continue;
    if (found.start > at)
      parts.push({ text: text.slice(at, found.start), kind: "text" });
    parts.push({ text: found.raw, kind: "unfilled" });
    at = found.end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), kind: "text" });
  return parts;
}

const PART_CLASS = {
  text: "text-ink-strong",
  reference: "text-accent-strong",
  unfilled: "text-warn",
} as const;

/** How long a plain value is, counted the way people count characters. */
const length = computed(() => {
  const count = [...props.value].length;
  return count === 1 ? "1 character" : `${count} characters`;
});
</script>

<template>
  <div
    class="flex min-w-0 flex-col gap-2"
    data-testid="secret-revealed-value"
    role="status">
    <div class="flex min-h-8 min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      <SecretFileChip v-if="file" :file="file" />
      <span
        v-else
        class="whitespace-nowrap text-[13px] leading-[22px] text-ink-muted"
        data-testid="secret-revealed-length">
        {{ length }}
      </span>
      <button
        v-if="hideLabel"
        type="button"
        class="shrink-0 cursor-pointer rounded-control"
        :aria-label="hideLabel"
        data-testid="secret-revealed-hide"
        @click="emit('hide')">
        <DbBadge tone="warn" class="gap-1">
          <EyeIcon class="h-3 w-3" aria-hidden="true" />
          Hide in {{ countdown }}
        </DbBadge>
      </button>
      <DbBadge v-else tone="warn" class="shrink-0">
        Hides in {{ countdown }}
      </DbBadge>
      <div
        v-if="$slots.actions || showReferences !== undefined"
        class="ml-auto flex flex-wrap items-center gap-3">
        <DbSwitch
          v-if="showReferences !== undefined"
          :model-value="showReferences"
          label="Show references"
          :loading="referencesLoading"
          data-testid="secret-show-references"
          @update:model-value="emit('update:showReferences', $event)" />
        <slot name="actions" />
      </div>
    </div>
    <p
      v-if="file?.encoding === 'base64'"
      class="text-[13px] leading-[22px] text-ink-faint">
      Binary file, nothing to preview.
    </p>
    <template v-else-if="multiline">
      <!-- Eight 20px lines plus the padding, then it scrolls. -->
      <pre
        class="max-h-[182px] overflow-auto rounded-control border border-accent/50 bg-canvas px-3 py-2.5 font-mono text-xs leading-5 text-accent-strong"
        tabindex="0"
        :aria-label="file ? `Content of ${file.name}` : 'Revealed value'"
        :data-testid="
          file ? undefined : 'secret-revealed-text'
        "><template v-if="segments"
          ><span
            v-for="(part, index) in segments"
            :key="index"
            :class="PART_CLASS[part.kind]"
            :data-reference="part.kind === 'reference' || undefined"
            :data-unfilled="part.kind === 'unfilled' || undefined"
            >{{ part.text }}</span
          ></template
        ><template v-else>{{ value }}</template></pre>
      <p
        v-if="lines > MAX_LINES"
        class="text-[13px] leading-[22px] text-ink-faint"
        data-testid="secret-revealed-lines">
        Showing {{ MAX_LINES }} of {{ lines }} lines. Scroll for the rest.
      </p>
    </template>
    <div
      v-else
      class="flex min-h-8 min-w-0 items-center rounded-control border border-accent/50 bg-canvas px-2.5">
      <!-- One line, never cut: a long value scrolls inside its box. A 19px
           line and the 11px thin scrollbar fill the box, so it keeps its
           height. -->
      <code
        v-if="value !== ''"
        class="min-w-0 flex-1 overflow-x-auto overflow-y-hidden whitespace-pre font-mono text-[13px] leading-[19px] text-accent-strong"
        tabindex="0"
        aria-label="Revealed value"
        data-testid="secret-revealed-text"
        ><template v-if="segments"
          ><span
            v-for="(part, index) in segments"
            :key="index"
            :class="PART_CLASS[part.kind]"
            :data-reference="part.kind === 'reference' || undefined"
            :data-unfilled="part.kind === 'unfilled' || undefined"
            >{{ part.text }}</span
          ></template
        ><template v-else>{{ value }}</template></code
      >
      <span v-else class="min-w-0 flex-1 truncate text-[13px] text-ink-faint">
        Empty value
      </span>
    </div>
    <p
      v-for="found in unfilled"
      :key="found.reference"
      class="text-xs text-ink-muted"
      data-testid="secret-unfilled-note">
      <span class="font-mono">{{ found.reference }}</span> stays as written.
      {{ unfilledReason(found) }}
    </p>
  </div>
</template>
