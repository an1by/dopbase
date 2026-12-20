import { onBeforeUnmount, ref, watch, type Ref } from "vue";

/**
 * Places a fixed popup, such as the key suggestions, just under an anchor
 * element: the caret marker in a text box. It stays inside the window,
 * moves above the anchor when there is no room below, and follows scrolls
 * and resizes while it is open. Being fixed, it is never cut off by a
 * scrolling dialog or editor around the anchor.
 */
export function useAnchoredPopup(
  anchor: Ref<HTMLElement | null>,
  popup: Ref<HTMLElement | null>,
  open: Ref<boolean>,
) {
  /** Hidden until the first placement, so it never flashes at 0,0. */
  const style = ref<Record<string, string>>({ visibility: "hidden" });

  function place(): void {
    const target = anchor.value;
    const element = popup.value;
    if (!target || !element) return;
    const rect = target.getBoundingClientRect();
    const gap = 4;
    const margin = 8;
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    const left = Math.max(
      margin,
      Math.min(rect.left, window.innerWidth - width - margin),
    );
    const below = rect.bottom + gap;
    const above = rect.top - gap - height;
    const top =
      below + height > window.innerHeight - margin && above >= margin
        ? above
        : below;
    style.value = { left: `${left}px`, top: `${top}px` };
  }

  function listen(on: boolean): void {
    const method = on ? "addEventListener" : "removeEventListener";
    window[method]("scroll", place, true);
    window[method]("resize", place);
  }

  watch(open, (isOpen) => {
    listen(isOpen);
    if (!isOpen) style.value = { visibility: "hidden" };
  });
  onBeforeUnmount(() => listen(false));

  return { style, place };
}
