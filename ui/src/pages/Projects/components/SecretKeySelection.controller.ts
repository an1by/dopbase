import { computed, onUnmounted, ref, watch } from "vue";
import type { Ref } from "vue";
import type { SecretMetadata } from "~/services";
import { copyText } from "~/utils/clipboard";

/** How long a copy confirmation stays on screen. */
export const COPIED_FOR = 1500;

/** What the panel shows when the browser refuses the clipboard. */
export const COPY_BLOCKED =
  "The browser blocked the copy. Select the key names and copy them by hand.";

/**
 * Picking rows in the secrets table and copying key names.
 *
 * Only names are involved: they're already on screen, so copying them
 * reads no value and needs no reauthentication. The selection is always
 * rows you can see: a key the filter hides or a reload removes is unticked,
 * so the count and Copy names match the screen, and another environment
 * starts with nothing picked. "Select all" picks the rows the filter shows.
 */
export function useSecretKeySelection(options: {
  /** The rows on screen, after the filter, in table order. */
  visible: Ref<SecretMetadata[] | null>;
  /** Changes when the table shows another environment. */
  scope: Ref<string>;
  /** Called with a message when the clipboard is refused. */
  onCopyError: (message: string) => void;
}) {
  const picked = ref<ReadonlySet<string>>(new Set());

  const visibleKeys = computed(() =>
    (options.visible.value ?? []).map((secret) => secret.key),
  );
  /** The picked keys, in table order. */
  const selectedKeys = computed(() =>
    visibleKeys.value.filter((key) => picked.value.has(key)),
  );
  const allVisibleSelected = computed(
    () =>
      visibleKeys.value.length > 0 &&
      visibleKeys.value.every((key) => picked.value.has(key)),
  );
  const someVisibleSelected = computed(
    () =>
      !allVisibleSelected.value &&
      visibleKeys.value.some((key) => picked.value.has(key)),
  );

  function isSelected(key: string): boolean {
    return picked.value.has(key);
  }

  function setSelected(key: string, on: boolean): void {
    const next = new Set(picked.value);
    if (on) next.add(key);
    else next.delete(key);
    picked.value = next;
  }

  /** Picks every row on screen, or drops them all when they're all picked. */
  function toggleAllVisible(): void {
    const next = new Set(picked.value);
    const drop = allVisibleSelected.value;
    for (const key of visibleKeys.value) {
      if (drop) next.delete(key);
      else next.add(key);
    }
    picked.value = next;
  }

  function clearSelection(): void {
    picked.value = new Set();
  }

  /** How many names the last Copy names put on the clipboard, briefly. */
  const copiedCount = ref<number | null>(null);
  /** The key whose name was just copied from its row, briefly. */
  const copiedName = ref<string | null>(null);
  let countTimer: ReturnType<typeof setTimeout> | null = null;
  let nameTimer: ReturnType<typeof setTimeout> | null = null;

  /** Copies the picked names, one per line. */
  async function copySelectedNames(): Promise<void> {
    const keys = selectedKeys.value;
    if (keys.length === 0) return;
    if (!(await copyText(keys.join("\n")))) {
      options.onCopyError(COPY_BLOCKED);
      return;
    }
    copiedCount.value = keys.length;
    if (countTimer) clearTimeout(countTimer);
    countTimer = setTimeout(() => (copiedCount.value = null), COPIED_FOR);
  }

  /** Copies one row's key name. */
  async function copyKeyName(key: string): Promise<void> {
    if (!(await copyText(key))) {
      options.onCopyError(COPY_BLOCKED);
      return;
    }
    copiedName.value = key;
    if (nameTimer) clearTimeout(nameTimer);
    nameTimer = setTimeout(() => (copiedName.value = null), COPIED_FOR);
  }

  // Untick what left the screen, so a key that comes back later, after a
  // filter change or a delete and re-add, isn't ticked without a click.
  watch(visibleKeys, (keys) => {
    const shown = new Set(keys);
    if ([...picked.value].every((key) => shown.has(key))) return;
    picked.value = new Set([...picked.value].filter((key) => shown.has(key)));
  });
  // "Copied 3 key names" describes the last copy, not a new selection.
  watch(selectedKeys, () => {
    copiedCount.value = null;
  });

  watch(options.scope, () => {
    clearSelection();
    copiedCount.value = null;
    copiedName.value = null;
  });
  onUnmounted(() => {
    if (countTimer) clearTimeout(countTimer);
    if (nameTimer) clearTimeout(nameTimer);
  });

  return {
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
  };
}
