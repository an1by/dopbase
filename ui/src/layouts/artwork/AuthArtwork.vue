<script setup lang="ts">
import { useId } from "vue";

/**
 * AuthArtwork — the moving dial behind the sign-in headline.
 *
 * Rings centred on the aside's left edge, so only their right half shows.
 * Each ring turns at its own speed and direction: ticks on the outside,
 * masked env keys running along the next ring, a combination-lock band, the
 * vault spokes, a light sweep and a breathing core. Only transforms and
 * opacity animate, and nothing moves when the visitor asks for reduced
 * motion. Pure decoration: hidden from assistive tech.
 */
const C = 500;

/** A point `r` from the centre at `degrees`, clockwise from 12 o'clock. */
function at(r: number, degrees: number) {
  const rad = ((degrees - 90) * Math.PI) / 180;
  return { x: C + r * Math.cos(rad), y: C + r * Math.sin(rad) };
}

// Outer ring: a tick every 2 degrees, a long one every 30.
const ticks = Array.from({ length: 180 }, (_, i) => {
  const major = i % 15 === 0;
  const from = at(470, i * 2);
  const to = at(major ? 446 : 462, i * 2);
  return { ...from, x2: to.x, y2: to.y, major };
});

// Vault ring: eight spokes and a bolt at each end.
const spokes = Array.from({ length: 8 }, (_, i) => {
  const from = at(96, i * 45 + 22.5);
  const to = at(240, i * 45 + 22.5);
  return { x1: from.x, y1: from.y, x2: to.x, y2: to.y };
});

// Combination-lock band: 12 segments around r = 330.
const BAND = 2 * Math.PI * 330;
const bandDash = `${BAND / 12 - 22} 22`;

const KEYS = [
  "API_KEY",
  "DATABASE_URL",
  "SMTP_PASSWORD",
  "JWT_SIGNING_KEY",
  "REDIS_URL",
  "OPENAI_API_KEY",
  "S3_ACCESS_KEY",
  "WEBHOOK_SECRET",
];
const keyText =
  KEYS.map((key) => `${key}=••••••••`).join("   ·   ") + "   ·   ";

const id = useId();
const keyPath = `auth-key-path-${id}`;
const sweepGradient = `auth-sweep-${id}`;
const glowGradient = `auth-glow-${id}`;
const sweepEnd = at(470, 42);
</script>

<template>
  <svg
    class="auth-artwork pointer-events-none absolute opacity-75 left-0 top-1/2 size-[max(100svh,760px)] -translate-x-1/2 -translate-y-1/2 text-brand-mark"
    viewBox="0 0 1000 1000"
    fill="none"
    aria-hidden="true"
    data-testid="auth-artwork">
    <defs>
      <radialGradient :id="glowGradient">
        <stop offset="0" stop-color="currentColor" stop-opacity="0.05" />
        <stop offset="1" stop-color="currentColor" stop-opacity="0" />
      </radialGradient>
      <linearGradient :id="sweepGradient" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="currentColor" stop-opacity="0" />
        <stop offset="1" stop-color="currentColor" stop-opacity="0.06" />
      </linearGradient>
      <path
        :id="keyPath"
        :d="`M ${C} ${C - 412} a 412 412 0 1 1 0 824 a 412 412 0 1 1 0 -824`" />
    </defs>

    <circle :cx="C" :cy="C" r="500" :fill="`url(#${glowGradient})`" />

    <!-- Light sweep, one turn every 14s. -->
    <g class="spin" style="--turn: 14s">
      <path
        :d="`M ${C} ${C} L ${C} ${C - 470} A 470 470 0 0 1 ${sweepEnd.x} ${sweepEnd.y} Z`"
        :fill="`url(#${sweepGradient})`" />
    </g>

    <!-- Outer ticks. -->
    <g class="spin" style="--turn: 180s">
      <circle
        :cx="C"
        :cy="C"
        r="470"
        stroke="currentColor"
        stroke-opacity="0.16" />
      <line
        v-for="(tick, i) in ticks"
        :key="i"
        :x1="tick.x"
        :y1="tick.y"
        :x2="tick.x2"
        :y2="tick.y2"
        stroke="currentColor"
        stroke-linecap="round"
        :stroke-width="tick.major ? 2 : 1"
        :stroke-opacity="tick.major ? 0.55 : 0.18" />
    </g>

    <!-- Masked keys running along the ring. -->
    <g class="spin reverse" style="--turn: 150s">
      <circle
        :cx="C"
        :cy="C"
        r="392"
        stroke="currentColor"
        stroke-opacity="0.3"
        stroke-dasharray="1 9" />
      <text
        class="font-mono"
        font-size="13"
        letter-spacing="1.5"
        fill="currentColor"
        fill-opacity="0.34">
        <textPath :href="`#${keyPath}`">{{ keyText }}</textPath>
      </text>
    </g>

    <!-- Combination-lock band with one open segment. -->
    <g class="spin" style="--turn: 95s">
      <circle
        :cx="C"
        :cy="C"
        r="330"
        stroke="currentColor"
        stroke-opacity="0.05"
        stroke-width="14"
        :stroke-dasharray="bandDash" />
      <circle
        :cx="C"
        :cy="C"
        r="330"
        stroke="currentColor"
        stroke-opacity="0.6"
        stroke-width="2"
        stroke-linecap="round"
        :stroke-dasharray="`${BAND / 12 - 22} ${BAND}`" />
    </g>

    <!-- Vault spokes and bolts. -->
    <g class="spin reverse" style="--turn: 64s">
      <circle
        :cx="C"
        :cy="C"
        r="240"
        stroke="currentColor"
        stroke-opacity="0.22" />
      <line
        v-for="(spoke, i) in spokes"
        :key="i"
        v-bind="spoke"
        stroke="currentColor"
        stroke-opacity="0.13" />
      <circle
        v-for="(spoke, i) in spokes"
        :key="`bolt-${i}`"
        :cx="spoke.x2"
        :cy="spoke.y2"
        r="4"
        fill="currentColor"
        fill-opacity="0.5" />
    </g>

    <!-- Core. -->
    <circle
      :cx="C"
      :cy="C"
      r="96"
      stroke="currentColor"
      stroke-opacity="0.32" />
    <circle
      class="breathe"
      :cx="C"
      :cy="C"
      r="56"
      fill="currentColor"
      fill-opacity="0.1" />
  </svg>
</template>

<style scoped>
.auth-artwork :is(.spin, .breathe) {
  transform-box: view-box;
  transform-origin: 500px 500px;
}

@media (prefers-reduced-motion: no-preference) {
  .spin {
    animation: auth-spin var(--turn) linear infinite;
  }
  .spin.reverse {
    animation-direction: reverse;
  }
  .breathe {
    animation: auth-breathe 4s ease-in-out infinite;
  }
}

@keyframes auth-spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes auth-breathe {
  0%,
  100% {
    transform: scale(0.86);
    opacity: 0.6;
  }
  50% {
    transform: scale(1.12);
    opacity: 1;
  }
}
</style>
