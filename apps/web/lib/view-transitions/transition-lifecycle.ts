/** Safety release for interrupted/no-op navigations; completion normally comes
 * from the route commit effect after React finishes its native animation. */
export const VIEW_TRANSITION_SETTLE_MS = 5000;

let settleTimeout: ReturnType<typeof setTimeout> | null = null;
let pendingSettle = false;
const waiters: Array<() => void> = [];

/** Arms suppression before navigation; the committed route's passive effect
 * releases it after React's animation. The timeout also covers cancellation. */
export function beginViewTransitionSettle() {
  pendingSettle = true;
  if (typeof document !== "undefined") {
    document.documentElement.dataset.nativeViewTransitionActive = "true";
  }
  if (settleTimeout) {
    clearTimeout(settleTimeout);
  }
  settleTimeout = setTimeout(
    finishViewTransitionSettle,
    VIEW_TRANSITION_SETTLE_MS,
  );
}

export function finishViewTransitionSettle() {
  pendingSettle = false;
  if (typeof document !== "undefined") {
    delete document.documentElement.dataset.nativeViewTransitionActive;
  }
  if (settleTimeout) {
    clearTimeout(settleTimeout);
    settleTimeout = null;
  }
  try {
    import("@/hooks/use-media-view-transition-name")
      .then(({ useActiveMediaTransitionStore }) => {
        useActiveMediaTransitionStore.getState().clearReturningTransition();
      })
      .catch(() => undefined);
  } catch {
    // noop
  }
  const queue = waiters.splice(0);
  for (const resolve of queue) {
    resolve();
  }
}

export function waitForViewTransitionSettle(): Promise<void> {
  if (!pendingSettle) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    waiters.push(resolve);
  });
}
