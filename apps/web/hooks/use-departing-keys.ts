import { useRef, useState } from "react";

const NO_KEYS: ReadonlySet<string> = new Set();

const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

type DepartingKeyUpdate = {
  previousVisible: ReadonlySet<string>;
  /** Null keeps the exiting set already in state. */
  exiting: ReadonlySet<string> | null;
};

export const reconcileDepartingKeys = (
  previousVisible: ReadonlySet<string> | null,
  visible: ReadonlySet<string>,
  exiting: ReadonlySet<string>,
  present: ReadonlySet<string>,
  animate: boolean,
): DepartingKeyUpdate | null => {
  const nextExiting = new Set(exiting);
  let exitingChanged = false;

  for (const key of nextExiting) {
    if (visible.has(key) || !present.has(key)) {
      nextExiting.delete(key);
      exitingChanged = true;
    }
  }

  if (animate && previousVisible) {
    for (const key of previousVisible) {
      if (!visible.has(key) && present.has(key) && !nextExiting.has(key)) {
        nextExiting.add(key);
        exitingChanged = true;
      }
    }
  }

  const previousChanged =
    previousVisible === null ||
    previousVisible.size !== visible.size ||
    [...visible].some((key) => !previousVisible.has(key)) ||
    [...previousVisible].some((key) => !visible.has(key));

  if (!exitingChanged && !previousChanged) return null;

  return {
    previousVisible: visible,
    exiting: exitingChanged
      ? nextExiting.size === 0
        ? NO_KEYS
        : nextExiting
      : null,
  };
};

export function useDepartingKeys(
  visibleKeys: readonly string[],
  presentKeys: readonly string[],
  animate = !prefersReducedMotion(),
) {
  const previousVisibleRef = useRef<ReadonlySet<string> | null>(null);
  const [exitingKeys, setExitingKeys] = useState<ReadonlySet<string>>(NO_KEYS);
  const visible = new Set(visibleKeys);
  const present = new Set(presentKeys);
  const update = reconcileDepartingKeys(
    previousVisibleRef.current,
    visible,
    exitingKeys,
    present,
    animate,
  );

  if (update) {
    // Keep the previous visible set until the exiting set has caught up, so a
    // second render still sees the key that just left.
    if (update.exiting) setExitingKeys(update.exiting);
    else previousVisibleRef.current = update.previousVisible;
  }

  const finishDeparture = (key: string) => {
    setExitingKeys((current) => {
      if (!current.has(key)) return current;
      const next = new Set(current);
      next.delete(key);
      return next.size === 0 ? NO_KEYS : next;
    });
  };

  return { exitingKeys, finishDeparture };
}
