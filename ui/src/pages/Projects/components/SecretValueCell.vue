<script setup lang="ts">
import { computed, ref, useId } from "vue";
import RevealedValue from "./RevealedValue.vue";
import SecretFileChip from "./SecretFileChip.vue";
import { DownloadIcon } from "~/assets/icons";
import { DbButton, DbCopyButton, DbSpinner } from "~/components/ui";
import type {
  FilledInValue,
  SecretFile,
  SecretMetadata,
} from "~/services/secrets.api";
import { scanReferences } from "~/utils/secret-references";

/**
 * SecretValueCell — what one secret shows in the Value column: dots, a
 * file chip, the revealed value in place, or a short "Copied". Clicking the
 * dots, or the chip of a text file, asks to reveal. A revealed value comes
 * with Copy, and a revealed file with Download too. A binary file has
 * nothing readable, so clicking its chip says why it stays hidden.
 * Hovering the dots says what a click does. While references are on, a
 * revealed value that has any can be flipped to the value apps get, and
 * Copy copies what is shown. Presentation-only.
 */
const props = defineProps<{
  secret: SecretMetadata;
  /** Whether you can read values here. Without it, names only. */
  canRead: boolean;
  /** Whether this value was just copied. */
  copied: boolean;
  /** Whether the value is on its way from the server. */
  revealing?: boolean;
  /** The revealed value, or null while it is hidden. */
  revealedValue: string | null;
  revealedFile: SecretFile | null;
  countdown: string;
  /** Keys a reference can name, to colour them. Null while references are off. */
  referenceKeys?: ReadonlySet<string> | null;
  /** Whether the revealed value shows filled in, not as stored. */
  showReferences?: boolean;
  /** The revealed value filled in, once asked for. */
  resolved?: FilledInValue | null;
  /** Whether the filled-in value is on its way. */
  resolvingReferences?: boolean;
}>();

const emit = defineEmits<{
  reveal: [];
  hide: [];
  download: [];
  "update:showReferences": [on: boolean];
}>();

/** Whether the revealed value has references that can be filled in. */
const canFill = computed(
  () =>
    !!props.referenceKeys &&
    !props.revealedFile &&
    props.revealedValue !== null &&
    scanReferences(props.revealedValue).length > 0,
);

/** The filled-in value, while it is the one on screen. */
const filledIn = computed(() =>
  canFill.value && props.showReferences === true
    ? (props.resolved ?? null)
    : null,
);

/** The value on screen, and what Copy copies. */
const shown = computed(() => filledIn.value?.value ?? props.revealedValue);

const tipId = useId();

const BINARY_TIP =
  "Binary (base64) files can't be revealed. Download the file instead.";

/** Whether the note on a binary file's chip is open. */
const binaryTip = ref(false);
</script>

<template>
  <span
    v-if="copied"
    class="font-mono text-[13px] leading-[22px] text-ok"
    role="status">
    Copied
  </span>
  <RevealedValue
    v-else-if="shown !== null"
    :value="shown"
    :file="revealedFile"
    :countdown="countdown"
    :reference-keys="referenceKeys"
    :self-key="secret.key"
    :hide-label="`Hide ${secret.key}`"
    :show-references="canFill ? (showReferences ?? false) : undefined"
    :unfilled="filledIn?.unfilled"
    :references-loading="resolvingReferences"
    @hide="emit('hide')"
    @update:show-references="emit('update:showReferences', $event)">
    <template #actions>
      <!-- The border keeps the button visible on the raised row. -->
      <DbCopyButton
        v-if="shown !== ''"
        :value="shown"
        class="shadow-[inset_0_0_0_1px_var(--color-line-strong)]"
        data-testid="secret-revealed-copy" />
      <DbButton
        v-if="revealedFile"
        size="sm"
        data-testid="secret-revealed-download"
        @click="emit('download')">
        <DownloadIcon class="h-3.5 w-3.5" />
        Download
      </DbButton>
    </template>
  </RevealedValue>
  <!-- In the slot the value will fill, in the same type as "Copied". -->
  <span
    v-else-if="revealing && !secret.file"
    class="inline-flex items-center gap-2 self-start font-mono text-[13px] leading-[22px] text-ink-muted"
    aria-busy="true"
    data-testid="secret-revealing">
    <DbSpinner class="h-3.5 w-3.5 shrink-0" />
    Loading…
  </span>
  <template v-else-if="secret.file">
    <button
      v-if="canRead && secret.file.encoding === 'text'"
      type="button"
      class="inline-flex max-w-full cursor-pointer self-start rounded-control text-left transition-opacity hover:opacity-80 disabled:cursor-progress disabled:hover:opacity-100"
      :aria-label="`Reveal ${secret.key}`"
      :aria-busy="revealing || undefined"
      :disabled="revealing"
      :title="revealing ? undefined : 'Reveal'"
      @click="emit('reveal')">
      <SecretFileChip :file="secret.file" :loading="revealing" />
    </button>
    <!-- Nothing to reveal in a binary file. A title never shows on a touch
         screen, so a click or tap opens the same note. -->
    <span
      v-else-if="canRead"
      class="relative inline-flex max-w-full self-start"
      :aria-busy="revealing || undefined">
      <button
        type="button"
        class="inline-flex max-w-full cursor-help rounded-control text-left"
        :aria-label="`Why ${secret.key} can't be revealed`"
        :aria-expanded="binaryTip"
        :title="BINARY_TIP"
        data-testid="secret-binary-chip"
        @click="binaryTip = !binaryTip"
        @blur="binaryTip = false"
        @keydown.esc="binaryTip = false">
        <SecretFileChip :file="secret.file" :loading="revealing" />
      </button>
      <span
        v-if="binaryTip"
        role="tooltip"
        class="absolute bottom-full left-0 z-10 mb-1.5 w-max max-w-[min(30rem,80vw)] rounded-control border border-line bg-raised px-2.5 py-1.5 text-[13px] leading-[18px] text-ink-strong shadow-xl"
        data-testid="secret-binary-tooltip">
        {{ BINARY_TIP }}
      </span>
    </span>
    <SecretFileChip v-else :file="secret.file" />
  </template>
  <!-- Hovering or focusing the dots says what a click does, never the
       value: nothing leaves the server until the click. -->
  <span v-else-if="canRead" class="group relative inline-flex self-start">
    <button
      type="button"
      class="-ml-1 cursor-pointer rounded-control px-1 font-mono text-[13px] leading-[22px] tracking-widest text-ink-muted transition-colors hover:text-ink-strong"
      :aria-label="`Reveal ${secret.key}`"
      :aria-describedby="tipId"
      @click="emit('reveal')">
      ••••••••••••••••
    </button>
    <span
      :id="tipId"
      role="tooltip"
      class="pointer-events-none invisible absolute bottom-full left-0 z-10 mb-1.5 w-max max-w-[min(30rem,80vw)] rounded-control border border-line bg-raised px-2.5 py-1.5 text-[13px] leading-[18px] opacity-0 shadow-xl transition-opacity group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100"
      data-testid="secret-reveal-tooltip">
      <span class="block font-medium text-ink-strong">Click to reveal</span>
      <!-- REVEAL_SECONDS in the panel controller. -->
      <span class="block text-ink-muted">
        Shows for 30 seconds and is logged.
      </span>
    </span>
  </span>
  <span
    v-else
    class="text-[13px] text-ink-faint"
    title="Your access shows names only">
    Hidden
  </span>
</template>
