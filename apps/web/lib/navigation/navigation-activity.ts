import { startTransition } from "react";

type NavigationRunner = (update: () => void) => void;
let runner: NavigationRunner = startTransition;

/** The persistent page boundary tracks all updates through our router helpers. */
export function registerNavigationActivity(next: NavigationRunner) {
  runner = next;
  return () => {
    if (runner === next) runner = startTransition;
  };
}

export function runWithNavigationActivity(update: () => void) {
  runner(update);
}
