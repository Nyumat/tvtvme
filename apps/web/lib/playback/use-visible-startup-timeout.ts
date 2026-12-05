"use client";

import { useEffect, useRef } from "react";

/** Hidden pages can suspend the animation frames needed to create the provider. */
export function useVisibleStartupTimeout({
  resetKey,
  timeoutMs,
  enabled,
  isReady,
  onTimeout,
}: {
  resetKey: string;
  timeoutMs: number;
  enabled: boolean;
  isReady: () => boolean;
  onTimeout: () => void;
}): void {
  const readyRef = useRef(isReady);
  const timeoutRef = useRef(onTimeout);
  readyRef.current = isReady;
  timeoutRef.current = onTimeout;

  useEffect(() => {
    if (!enabled) return;

    let remaining = timeoutMs;
    let startedAt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let finished = false;

    const pause = () => {
      if (timer === undefined) return;
      clearTimeout(timer);
      timer = undefined;
      remaining = Math.max(0, remaining - (performance.now() - startedAt));
    };

    const syncVisibility = () => {
      if (document.visibilityState !== "visible") {
        pause();
        return;
      }
      if (finished || timer !== undefined) return;
      startedAt = performance.now();
      timer = setTimeout(() => {
        // Visibility may have changed before its event was delivered.
        if (document.visibilityState !== "visible") {
          pause();
          return;
        }
        timer = undefined;
        finished = true;
        if (!readyRef.current()) timeoutRef.current();
      }, remaining);
    };

    document.addEventListener("visibilitychange", syncVisibility);
    syncVisibility();
    return () => {
      pause();
      document.removeEventListener("visibilitychange", syncVisibility);
    };
  }, [enabled, resetKey, timeoutMs]);
}
