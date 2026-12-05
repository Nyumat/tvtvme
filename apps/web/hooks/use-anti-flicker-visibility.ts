"use client";

import { useEffect, useRef, useState } from "react";

type AntiFlickerOptions = {
  /** Delay before the surface is allowed to appear. Resolves faster → never flashes. */
  showDelayMs?: number;
  /** Once shown, keep the surface up at least this long to avoid a blink. */
  minVisibleMs?: number;
};

/**
 * Keeps transient loading surfaces from flashing on fast resolves.
 *
 * - `active` must stay true for `showDelayMs` before `true` is returned.
 * - Once visible, `true` is held for at least `minVisibleMs` after it first showed.
 */
export function useAntiFlickerVisibility(
  active: boolean,
  { showDelayMs = 260, minVisibleMs = 480 }: AntiFlickerOptions = {},
): boolean {
  const [visible, setVisible] = useState(false);
  const shownAtRef = useRef<number | null>(null);

  useEffect(() => {
    if (active) {
      if (visible) {
        return undefined;
      }

      const timer = window.setTimeout(() => {
        shownAtRef.current = Date.now();
        setVisible(true);
      }, showDelayMs);

      return () => window.clearTimeout(timer);
    }

    if (!visible) {
      return undefined;
    }

    const elapsed = Date.now() - (shownAtRef.current ?? Date.now());
    const remaining = Math.max(0, minVisibleMs - elapsed);
    const timer = window.setTimeout(() => {
      shownAtRef.current = null;
      setVisible(false);
    }, remaining);

    return () => window.clearTimeout(timer);
  }, [active, visible, showDelayMs, minVisibleMs]);

  return visible;
}
