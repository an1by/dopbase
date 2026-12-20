<script setup lang="ts">
import { computed, nextTick, ref, toRef, watch } from "vue";
import { useSecretKeySelection } from "./SecretKeySelection.controller";
import SecretValueCell from "./SecretValueCell.vue";
import {
  DbBadge,
  DbButton,
  DbCheckbox,
  DbExpand,
  DbMenu,
  DbMenuItem,
} from "~/components/ui";
import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  EyeOffIcon,
  HistoryIcon,
  PencilIcon,
  TrashIcon,
} from "~/assets/icons";
import { formatAge, formatDateTime } from "~/utils/format";
import { NARROW_SCREEN, useMediaQuery } from "~/composable";
import type { FilledInValue, SecretFile, SecretMetadata } from "~/services";

/**
 * SecretsTable — the rows of one environment, with picking rows to copy
 * their key names.
 *
 * Owns only what is on screen: which rows are picked, which long names are
 * open, which date shows in full. Every action on a secret goes up as an
 * event, and the revealed value comes down from the panel's controller, so
 * the table never fetches a value. Picks live here, so switching to the
 * Editor and back clears them. A revealed value shows inside its own Value
 * cell, where its dots were.
 *
 * A secret stored from a file shows a chip with its filename. Each row has
 * one menu, and its items depend on what the secret holds: a binary file
 * can be downloaded and copied as base64, never revealed.
 */
const props = defineProps<{
  /** The rows to show, after the filter. */
  secrets: SecretMetadata[];
  /** The filter text, for the message when nothing matches. */
  filter: string;
  environmentId: string;
  canRead: boolean;
  canWrite: boolean;
  /** Keys a reference can name, to colour them. Null while references are off. */
  referenceKeys: ReadonlySet<string> | null;
  /** The key whose value was just copied. */
  copiedKey: string | null;
  revealedKey: string | null;
  /** The key whose value is on its way, to show it is loading. */
  revealingKey: string | null;
  revealedValue: string | null;
  revealedFile: SecretFile | null;
  revealCountdown: string;
  showReferences: boolean;
  revealedResolved: FilledInValue | null;
  /** Whether the filled-in value is on its way. */
  resolvingReferences: boolean;
}>();

const emit = defineEmits<{
  reveal: [key: string];
  hide: [];
  "download-revealed": [];
  "download-file": [key: string];
  "copy-value": [key: string];
  history: [key: string];
  edit: [secret: SecretMetadata];
  delete: [secret: SecretMetadata];
  "update:showReferences": [on: boolean];
  /** The browser refused the clipboard. */
  "copy-error": [message: string];
  /** A copy of key names worked. */
  copied: [];
}>();

// Names are on screen already, so copying them reads no value.
const {
  selectedKeys,
  allVisibleSelected,
  someVisibleSelected,
  isSelected,
  setSelected,
  toggleAllVisible,
  clearSelection,
  copiedCount,
  copiedName,
  copySelectedNames,
  copyKeyName,
} = useSecretKeySelection({
  visible: toRef(props, "secrets"),
  scope: toRef(props, "environmentId"),
  onCopyError: (message) => emit("copy-error", message),
});

watch([copiedCount, copiedName], ([count, name]) => {
  if (count !== null || name !== null) emit("copied");
});

/**
 * A key split after each underscore, so a long name wraps at a word
 * boundary instead of mid-word. `<wbr>` adds no characters, so selecting
 * the text still copies the key as it is.
 */
function keyParts(key: string): string[] {
  return key.split(/(?<=_)/);
}

/**
 * The key whose full name is showing. A name too long for its cell is cut
 * with "…" until it's clicked, like a value behind its dots. One thing
 * opens at a time: showing a name hides a revealed value, and revealing a
 * value folds the name back.
 */
const expandedKey = ref<string | null>(null);
/** The table, to measure which names don't fit. */
const tableRef = ref<HTMLElement | null>(null);
/** Keys whose name is cut off. Only these can be clicked open. */
const cutKeys = ref<ReadonlySet<string>>(new Set());

function measureKeys(): void {
  const table = tableRef.value;
  if (!table) return;
  const next = new Set<string>();
  for (const name of table.querySelectorAll<HTMLElement>("[data-key-name]")) {
    const key = name.dataset.keyName ?? "";
    // An open name wraps to fit, so it stays a toggle to fold it back.
    if (key === expandedKey.value || name.scrollWidth > name.clientWidth) {
      next.add(key);
    }
  }
  cutKeys.value = next;
}

/** Whether a key's name is cut off or open, so a click can toggle it. */
function canExpand(key: string): boolean {
  return expandedKey.value === key || cutKeys.value.has(key);
}

function toggleKey(key: string): void {
  if (expandedKey.value === key) {
    expandedKey.value = null;
    return;
  }
  if (!canExpand(key)) return;
  if (props.revealedKey !== null) emit("hide");
  expandedKey.value = key;
}

watch(
  () => props.revealedKey,
  (key) => {
    if (key !== null) expandedKey.value = null;
  },
);
watch(
  () => props.environmentId,
  () => {
    expandedKey.value = null;
  },
);
// Measure again whenever the rows or the open name change.
watch(
  [() => props.secrets, expandedKey],
  ([rows]) => {
    const open = expandedKey.value;
    if (open !== null && !rows.some((secret) => secret.key === open)) {
      expandedKey.value = null;
    }
    void nextTick(measureKeys);
  },
  { flush: "post" },
);
// The cell width changes with the window, so a name may start or stop fitting.
watch(tableRef, (table, _old, onCleanup) => {
  if (!table) return;
  measureKeys();
  if (typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(() => measureKeys());
  observer.observe(table);
  onCleanup(() => observer.disconnect());
});

// Below 640px the Value column is hidden, so a file chip, a value on its
// way or a revealed value sits under its key.
const narrow = useMediaQuery(NARROW_SCREEN);

/** Whether a row has something to show under its key on a narrow screen. */
function showsUnderKey(secret: SecretMetadata): boolean {
  return (
    secret.file !== undefined ||
    props.revealedKey === secret.key ||
    props.revealingKey === secret.key ||
    props.copiedKey === secret.key
  );
}

/** The row whose full Updated date is showing after a click or tap. */
const dateTipKey = ref<string | null>(null);

function toggleDateTip(key: string): void {
  dateTipKey.value = dateTipKey.value === key ? null : key;
}

const copiedNamesLabel = computed(() =>
  copiedCount.value === null
    ? null
    : `Copied ${copiedCount.value} key ${copiedCount.value === 1 ? "name" : "names"}`,
);

/** What a row's value cell shows, under its key or in the Value column. */
function valueCell(secret: SecretMetadata) {
  return {
    secret,
    canRead: props.canRead,
    copied: props.copiedKey === secret.key,
    revealing: props.revealingKey === secret.key,
    revealedValue:
      props.revealedKey === secret.key ? props.revealedValue : null,
    revealedFile: props.revealedFile,
    countdown: props.revealCountdown,
    referenceKeys: props.referenceKeys,
    showReferences: props.showReferences,
    resolved: props.revealedResolved,
    resolvingReferences: props.resolvingReferences,
  };
}

function valueCellEvents(secret: SecretMetadata) {
  return {
    reveal: () => emit("reveal", secret.key),
    hide: () => emit("hide"),
    download: () => emit("download-revealed"),
    "update:showReferences": (on: boolean) => emit("update:showReferences", on),
  };
}
</script>

<template>
  <div class="overflow-x-auto rounded-card border border-line bg-panel">
    <DbExpand>
      <div
        v-if="selectedKeys.length > 0"
        class="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line-soft bg-accent-soft px-4 py-2 text-sm"
        role="region"
        aria-label="Selected keys"
        data-testid="secrets-selection">
        <span class="font-medium text-ink-strong">
          {{ selectedKeys.length }} selected
        </span>
        <DbButton
          size="sm"
          data-testid="secrets-copy-names"
          @click="copySelectedNames">
          <CheckIcon v-if="copiedCount !== null" class="h-4 w-4 text-ok" />
          <CopyIcon v-else class="h-4 w-4" />
          {{ copiedNamesLabel ?? "Copy names" }}
        </DbButton>
        <DbButton
          size="sm"
          variant="ghost"
          data-testid="secrets-clear-selection"
          @click="clearSelection">
          Clear
        </DbButton>
        <span class="sr-only" aria-live="polite">{{
          copiedNamesLabel ?? ""
        }}</span>
      </div>
    </DbExpand>
    <!-- Mounted always: a live region added with its text isn't read. -->
    <span class="sr-only" aria-live="polite">{{
      revealingKey ? `Loading ${revealingKey}` : ""
    }}</span>
    <table
      ref="tableRef"
      class="min-w-full text-left text-sm"
      data-testid="secrets-table">
      <thead>
        <tr class="border-b border-line-soft">
          <th class="h-11 w-10 pl-4 pr-0">
            <DbCheckbox
              :model-value="allVisibleSelected"
              :indeterminate="someVisibleSelected"
              :disabled="secrets.length === 0"
              aria-label="Select every key shown"
              data-testid="secrets-select-all"
              @update:model-value="toggleAllVisible" />
          </th>
          <th class="h-11 px-4 font-medium text-ink-muted">Key</th>
          <th class="hidden h-11 px-4 font-medium text-ink-muted sm:table-cell">
            Value
          </th>
          <th
            class="hidden h-11 px-2 text-right font-medium text-ink-muted md:table-cell">
            Updated
          </th>
          <th class="h-11 w-12 px-2">
            <span class="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-if="secrets.length === 0">
          <td
            colspan="5"
            class="px-4 py-8 text-center text-ink-muted"
            data-testid="secrets-no-match">
            No keys match “{{ filter.trim() }}”.
          </td>
        </tr>
        <tr
          v-for="secret in secrets"
          :key="secret.key"
          class="group border-b border-line-soft transition-colors last:border-b-0 hover:bg-raised"
          :class="revealedKey === secret.key ? 'bg-raised' : ''"
          data-testid="secret-row"
          :data-key="secret.key"
          :data-selected="isSelected(secret.key) || undefined">
          <td class="w-10 py-2.5 pl-4 pr-0 align-top">
            <div class="flex min-h-8 items-center">
              <DbCheckbox
                :model-value="isSelected(secret.key)"
                :aria-label="`Select ${secret.key}`"
                data-testid="secret-select"
                @update:model-value="setSelected(secret.key, $event)" />
            </div>
          </td>
          <td class="h-[52px] w-full max-w-0 px-4 py-2.5 align-top sm:w-[30%]">
            <p
              class="flex min-h-8 items-center gap-1 font-mono text-sm leading-[22px] text-ink-strong">
              <component
                :is="canExpand(secret.key) ? 'button' : 'span'"
                :type="canExpand(secret.key) ? 'button' : undefined"
                class="min-w-0 rounded-control text-left"
                :class="[
                  expandedKey === secret.key
                    ? '[overflow-wrap:anywhere]'
                    : 'truncate',
                  canExpand(secret.key)
                    ? 'cursor-pointer hover:text-ink-strong focus-visible:outline-2 focus-visible:outline-accent'
                    : '',
                ]"
                :aria-expanded="
                  canExpand(secret.key) ? expandedKey === secret.key : undefined
                "
                :title="
                  !canExpand(secret.key)
                    ? undefined
                    : expandedKey === secret.key
                      ? 'Click to shorten'
                      : 'Click to show the full name'
                "
                :data-key-name="secret.key"
                data-testid="secret-key"
                @click="toggleKey(secret.key)">
                <template v-if="expandedKey === secret.key"
                  ><template
                    v-for="(part, index) in keyParts(secret.key)"
                    :key="index"
                    >{{ part }}<wbr /></template></template
                ><template v-else>{{ secret.key }}</template>
              </component>
              <button
                type="button"
                class="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-control text-ink-faint transition-colors hover:bg-line hover:text-ink-strong focus-visible:text-ink-strong group-hover:text-ink-muted group-focus-within:text-ink-muted"
                :aria-label="
                  copiedName === secret.key
                    ? `Copied ${secret.key}`
                    : `Copy key ${secret.key}`
                "
                :title="copiedName === secret.key ? 'Copied' : 'Copy key'"
                data-testid="secret-copy-key"
                @click="copyKeyName(secret.key)">
                <CheckIcon
                  v-if="copiedName === secret.key"
                  class="h-3.5 w-3.5 text-ok" />
                <CopyIcon v-else class="h-3.5 w-3.5" />
              </button>
            </p>
            <p class="text-[13px] text-ink-muted md:hidden">
              v{{ secret.version }} · {{ formatAge(secret.updatedAt) }}
            </p>
            <DbExpand>
              <div v-if="narrow && showsUnderKey(secret)" class="mt-1.5">
                <SecretValueCell
                  v-bind="valueCell(secret)"
                  v-on="valueCellEvents(secret)" />
              </div>
            </DbExpand>
          </td>
          <td
            class="hidden max-w-0 px-4 py-2.5 align-top sm:table-cell sm:w-[70%]">
            <DbExpand>
              <div
                v-if="!narrow"
                class="flex min-h-8 min-w-0 flex-col justify-center">
                <SecretValueCell
                  v-bind="valueCell(secret)"
                  v-on="valueCellEvents(secret)" />
              </div>
            </DbExpand>
          </td>
          <td
            class="hidden whitespace-nowrap py-2.5 pl-2 pr-1 align-top md:table-cell md:w-px">
            <div class="relative flex min-h-8 items-center justify-end gap-2">
              <!-- The border keeps the badge visible on a hovered row,
                   where the fill and the row share a colour. -->
              <DbBadge
                class="shadow-[inset_0_0_0_1px_var(--color-line-strong)]">
                v{{ secret.version }}
              </DbBadge>
              <button
                type="button"
                class="min-w-7 cursor-pointer rounded-control text-right text-[13px] text-ink-muted transition-colors hover:text-ink-strong"
                :class="dateTipKey === secret.key ? 'text-ink-strong' : ''"
                :aria-label="`Updated ${formatDateTime(secret.updatedAt)}`"
                :aria-expanded="dateTipKey === secret.key"
                @click="toggleDateTip(secret.key)"
                @blur="dateTipKey = null">
                <time
                  :datetime="secret.updatedAt"
                  :title="formatDateTime(secret.updatedAt)"
                  data-testid="secret-updated">
                  {{ formatAge(secret.updatedAt) }}
                </time>
              </button>
              <!-- Touch screens never show a title, so a click or tap
                   opens the same date here. -->
              <span
                v-if="dateTipKey === secret.key"
                role="tooltip"
                class="absolute right-full top-1/2 z-10 mr-2 -translate-y-1/2 whitespace-nowrap rounded-control border border-line bg-raised px-2.5 py-1.5 text-[13px] text-ink-strong shadow-xl"
                data-testid="secret-updated-tooltip">
                {{ formatDateTime(secret.updatedAt) }}
              </span>
            </div>
          </td>
          <td class="w-12 px-2 py-2.5 text-right align-top">
            <DbMenu :label="`Actions for ${secret.key}`">
              <template v-if="canRead">
                <!-- Nothing readable in a binary file: download it, or
                     copy the base64 text it is stored as. -->
                <template v-if="secret.file?.encoding === 'base64'">
                  <DbMenuItem
                    :disabled="revealingKey === secret.key"
                    @select="emit('download-file', secret.key)">
                    <template #icon><DownloadIcon class="h-4 w-4" /></template>
                    Download file
                  </DbMenuItem>
                  <DbMenuItem
                    :disabled="revealingKey === secret.key"
                    @select="emit('copy-value', secret.key)">
                    <template #icon><CopyIcon class="h-4 w-4" /></template>
                    Copy as base64
                  </DbMenuItem>
                </template>
                <template v-else>
                  <DbMenuItem
                    v-if="revealedKey !== secret.key"
                    :disabled="revealingKey === secret.key"
                    @select="emit('reveal', secret.key)">
                    <template #icon><EyeIcon class="h-4 w-4" /></template>
                    Reveal
                  </DbMenuItem>
                  <DbMenuItem v-else @select="emit('hide')">
                    <template #icon><EyeOffIcon class="h-4 w-4" /></template>
                    Hide
                  </DbMenuItem>
                  <DbMenuItem
                    :disabled="revealingKey === secret.key"
                    @select="emit('copy-value', secret.key)">
                    <template #icon><CopyIcon class="h-4 w-4" /></template>
                    Copy value
                  </DbMenuItem>
                  <DbMenuItem
                    v-if="secret.file"
                    :disabled="revealingKey === secret.key"
                    @select="emit('download-file', secret.key)">
                    <template #icon><DownloadIcon class="h-4 w-4" /></template>
                    Download file
                  </DbMenuItem>
                </template>
              </template>
              <DbMenuItem @select="emit('history', secret.key)">
                <template #icon><HistoryIcon class="h-4 w-4" /></template>
                History
              </DbMenuItem>
              <template v-if="canWrite">
                <DbMenuItem @select="emit('edit', secret)">
                  <template #icon><PencilIcon class="h-4 w-4" /></template>
                  Edit value
                </DbMenuItem>
                <div class="my-0.5 h-px bg-line-soft" role="separator" />
                <DbMenuItem tone="danger" @select="emit('delete', secret)">
                  <template #icon><TrashIcon class="h-4 w-4" /></template>
                  Delete
                </DbMenuItem>
              </template>
            </DbMenu>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
