<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";

/**
 * DbExpand — wraps a part of the page whose height changes while someone
 * works: a hint that appears as they type, fields a toggle reveals, an
 * error after submit. When the height changes the wrapper slides to the new
 * one, so what sits below moves smoothly instead of jumping.
 *
 * Keep the `v-if` inside: `<DbExpand><p v-if="error">…</p></DbExpand>`.
 * Margins on the content stay inside the wrapper, so an empty wrapper takes
 * no space. In a flex or grid parent with a gap, pass that gap: an empty
 * wrapper then cancels it with a negative top margin. A margin class on the
 * wrapper itself, such as `-mt-2`, applies while it has content.
 *
 * Clipping and the fixed height apply only while it moves, so focus rings
 * and menus inside work as usual. Nothing moves for people who ask for
 * reduced motion, or when the wrapper was hidden (a dialog opening).
 */
const props = defineProps<{
  /** The parent's gap, as a CSS length such as `0.75rem`. */
  gap?: string;
  /**
   * Also slide open when it first shows, for a wrapper that comes and goes
   * with its content, such as a table row inserted under the one clicked.
   */
  appear?: boolean;
}>();

const DURATION = 180;
const EASING = "cubic-bezier(0.2, 0, 0, 1)";

const outer = ref<HTMLElement | null>(null);
const inner = ref<HTMLElement | null>(null);

let height = 0;
let width = 0;
let shown = false;
let observer: ResizeObserver | null = null;
let motion: Animation | null = null;

function isShown(el: HTMLElement): boolean {
  return el.getClientRects().length > 0;
}

/**
 * While empty, cancel the parent's gap. With content, drop the inline
 * margin so a margin class on the wrapper (`-mt-2`) applies.
 */
function placeMargin(el: HTMLElement, contentHeight: number): void {
  if (!props.gap) return;
  el.style.marginTop = contentHeight === 0 ? `calc(-1 * ${props.gap})` : "";
}

/** Whether it may move: the browser can, and nobody asked it not to. */
function canSlide(el: HTMLElement): boolean {
  const reduced =
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  return typeof el.animate === "function" && !reduced;
}

function settle(el: HTMLElement): void {
  el.style.overflow = "";
  delete el.dataset.expanding;
  motion = null;
}

function resize(): void {
  const box = outer.value;
  const content = inner.value;
  if (!box || !content) return;
  const next = content.offsetHeight;
  const wasShown = shown;
  const wasWidth = width;
  shown = isShown(box);
  width = content.offsetWidth;
  if (next === height) return;

  // At rest the wrapper has already taken the new height, so start from
  // the last one. Mid-slide, start from where it is on screen.
  const from = motion ? box.getBoundingClientRect().height : height;
  const fromMargin = getComputedStyle(box).marginTop;
  const opening = height === 0;
  height = next;
  placeMargin(box, next);
  motion?.cancel();

  // Follow without sliding when a wrapper inside is already sliding, when
  // the text reflowed to a new width (a window resize), or when the change
  // comes from a textarea someone is typing in or resizing: it grows line by
  // line and must never be clipped.
  const nested = content.querySelector("[data-expanding]") !== null;
  const reflowed = width !== wasWidth && !opening && next > 0;
  const typing =
    content.querySelector("textarea:focus, textarea:active") !== null;
  if (!wasShown || !shown || nested || reflowed || typing || !canSlide(box)) {
    settle(box);
    return;
  }

  slide(box, content, from, next, fromMargin, opening);
}

function slide(
  box: HTMLElement,
  content: HTMLElement,
  from: number,
  to: number,
  fromMargin: string,
  opening: boolean,
): void {
  box.style.overflow = "hidden";
  box.dataset.expanding = "";
  const toMargin = getComputedStyle(box).marginTop;
  const run = box.animate(
    props.gap
      ? [
          { height: `${from}px`, marginTop: fromMargin },
          { height: `${to}px`, marginTop: toMargin },
        ]
      : [{ height: `${from}px` }, { height: `${to}px` }],
    { duration: DURATION, easing: EASING },
  );
  motion = run;
  run.onfinish = () => {
    if (motion === run) settle(box);
  };
  if (opening) {
    content.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: DURATION,
      easing: EASING,
    });
  }
}

onMounted(() => {
  const box = outer.value;
  const content = inner.value;
  if (!box || !content) return;
  height = content.offsetHeight;
  width = content.offsetWidth;
  shown = isShown(box);
  placeMargin(box, height);
  if (props.appear && shown && height > 0 && canSlide(box)) {
    slide(box, content, 0, height, getComputedStyle(box).marginTop, true);
  }
  if (typeof ResizeObserver === "undefined") return;
  observer = new ResizeObserver(resize);
  observer.observe(content);
});

onBeforeUnmount(() => {
  observer?.disconnect();
  motion?.cancel();
});
</script>

<template>
  <div ref="outer">
    <!-- A flex column, like the forms it sits in: children stretch, keep
         their own margins inside, and self-start still works. -->
    <div ref="inner" class="flex flex-col" data-expand-content>
      <slot />
    </div>
  </div>
</template>
