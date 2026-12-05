"use client";

/**
 * Tracks where a navigation was launched from so the outgoing/incoming page can
 * expand from that exact point (the View Transitions "enlarge from click"
 * effect). The coordinates are exposed as CSS custom properties on the document
 * element, which the `::view-transition-*` pseudo-elements inherit.
 */
const ORIGIN_TTL_MS = 1200;

let pointerOrigin: { x: number; y: number; at: number } | null = null;

function applyOrigin(x: number, y: number) {
  const root = document.documentElement;
  root.style.setProperty("--vt-origin-x", `${Math.round(x)}px`);
  root.style.setProperty("--vt-origin-y", `${Math.round(y)}px`);
}

/**
 * Records the click point. Keyboard-activated clicks (`detail === 0`) carry no
 * real coordinates, so they clear the pointer origin and let the transition
 * fall back to the viewport center.
 */
export function recordViewTransitionOriginFromEvent(event: {
  clientX: number;
  clientY: number;
  detail: number;
}) {
  if (event.detail <= 0) {
    pointerOrigin = null;
    return;
  }

  pointerOrigin = {
    x: event.clientX,
    y: event.clientY,
    at: performance.now(),
  };
}

/**
 * Applies the most recent click origin, or a sensible focal fallback
 * (slightly above center) for programmatic/keyboard navigations. Called right
 * before the router update so the properties are set when the browser captures
 * its snapshots.
 */
export function prepareViewTransitionOrigin() {
  if (typeof document === "undefined") return;

  const isFresh =
    pointerOrigin !== null &&
    performance.now() - pointerOrigin.at <= ORIGIN_TTL_MS;

  if (isFresh && pointerOrigin) {
    applyOrigin(pointerOrigin.x, pointerOrigin.y);
    return;
  }

  applyOrigin(window.innerWidth * 0.5, window.innerHeight * 0.42);
}
