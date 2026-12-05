"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef } from "react";
import {
  commitNavigationEntry,
  consumePendingRouteSnapshot,
  findSnapshotAnchor,
  getRelativeUrl,
  readRouteSnapshot,
  recordNavigationOrigin,
  type RouteSnapshot,
} from "@/lib/navigation/route-restoration";
import { isMediaDetailPath } from "@/lib/view-transitions/route-intent";
import { navigateFromAnchor } from "@/lib/view-transitions/navigate";
import { recordViewTransitionOriginFromEvent } from "@/lib/view-transitions/origin";
import {
  captureAllCarouselScrollProgresses,
  captureCarouselScrollProgress,
  revealCarouselItem,
  restorePageCarouselScrolls,
} from "@/components/ui/carousel";
import { shouldSkipRouteScrollManagement } from "@/lib/ffs/ffs-host-paths";

export const scrollToTop = () => {
  const html = document.documentElement;
  const previous = html.style.scrollBehavior;

  html.style.scrollBehavior = "auto";
  window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  html.style.scrollBehavior = previous;
};

type StabilizeScrollTopHandle = {
  cancel: () => void;
};

let activeStabilize: StabilizeScrollTopHandle | null = null;

/**
 * Set while a route snapshot restore owns the scroll position. Detail pages
 * mount `MediaDetailScrollReset`, which would otherwise queue scroll-to-top
 * timers that fight the restore and flash the top of the page before the
 * anchor lands.
 */
let restoreInProgress = false;

export const stabilizeScrollTop = (
  delaysMs: number[] = [0, 50, 150, 400, 550, 700],
): StabilizeScrollTopHandle => {
  if (restoreInProgress) {
    return {
      cancel: () => {
        /* restore owns scroll */
      },
    };
  }

  activeStabilize?.cancel();

  const timeouts: number[] = [];
  let rafId = 0;
  let cancelled = false;

  const run = () => {
    if (cancelled) return;
    scrollToTop();
  };

  run();
  for (const delay of delaysMs) {
    if (delay === 0) {
      rafId = window.requestAnimationFrame(run);
      continue;
    }
    timeouts.push(window.setTimeout(run, delay));
  }

  const handle: StabilizeScrollTopHandle = {
    cancel: () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      for (const timeout of timeouts) window.clearTimeout(timeout);
      if (activeStabilize === handle) activeStabilize = null;
    },
  };

  activeStabilize = handle;
  return handle;
};

const cancelActiveStabilize = () => {
  activeStabilize?.cancel();
};

export const RouteScrollReset = () => {
  const pathname = usePathname();
  const router = useRouter();
  const routerRef = useRef(router);
  routerRef.current = router;

  const popNavigationRef = useRef(false);

  useEffect(() => {
    if ("scrollRestoration" in window.history) {
      window.history.scrollRestoration = "manual";
    }

    const handlePopState = () => {
      popNavigationRef.current = true;
    };

    const handleClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }

      const target = event.target;
      if (!(target instanceof Element)) return;

      const transitionTarget = target.closest("[data-transition-href]");
      if (transitionTarget instanceof HTMLElement) {
        const transitionHref = transitionTarget.dataset.transitionHref;
        if (transitionHref) {
          const nextUrl = new URL(transitionHref, window.location.href);
          if (
            nextUrl.origin === window.location.origin &&
            !shouldSkipRouteScrollManagement(
              window.location.pathname,
              window.location.host,
            ) &&
            !shouldSkipRouteScrollManagement(
              nextUrl.pathname,
              window.location.host,
            ) &&
            !(
              nextUrl.pathname === window.location.pathname &&
              nextUrl.search === window.location.search
            )
          ) {
            event.preventDefault();
            recordViewTransitionOriginFromEvent(event);
            navigateFromAnchor(
              routerRef.current,
              transitionTarget,
              `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`,
              { scroll: !isMediaDetailPath(nextUrl.pathname) },
            );
            return;
          }
        }
      }

      const anchor = target.closest("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.hasAttribute("download")) return;
      if (anchor.dataset.vtSkip === "true") return;
      if (anchor.dataset.vtManual === "true") return;
      // Radix menu/dialog close handlers require an unprevented click. Let
      // their Links own navigation; the page boundary still supplies motion.
      if (anchor.closest('[role="menuitem"], [role="dialog"]')) return;

      const nextUrl = new URL(anchor.href, window.location.href);
      if (nextUrl.origin !== window.location.origin) return;
      if (
        shouldSkipRouteScrollManagement(
          window.location.pathname,
          window.location.host,
        ) ||
        shouldSkipRouteScrollManagement(nextUrl.pathname, window.location.host)
      ) {
        return;
      }
      if (
        nextUrl.pathname === window.location.pathname &&
        nextUrl.search === window.location.search
      ) {
        return;
      }

      recordNavigationOrigin(nextUrl, anchor, {
        carouselScrollProgress:
          captureCarouselScrollProgress(anchor) ?? undefined,
        pageCarouselScrolls: captureAllCarouselScrollProgresses(),
      });

      event.preventDefault();
      recordViewTransitionOriginFromEvent(event);
      const href = `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`;
      navigateFromAnchor(routerRef.current, anchor, href, {
        scroll: !isMediaDetailPath(nextUrl.pathname),
      });
    };

    window.addEventListener("popstate", handlePopState);
    document.addEventListener("click", handleClick, true);
    return () => {
      window.removeEventListener("popstate", handlePopState);
      document.removeEventListener("click", handleClick, true);
    };
  }, []);

  useLayoutEffect(() => {
    cancelActiveStabilize();

    if (
      shouldSkipRouteScrollManagement(pathname, window.location.host) ||
      document.documentElement.classList.contains("ffs-admin-root")
    ) {
      return;
    }

    const currentUrl = getRelativeUrl();
    commitNavigationEntry(currentUrl);
    const snapshot =
      consumePendingRouteSnapshot(currentUrl) ??
      (popNavigationRef.current ? readRouteSnapshot(currentUrl) : null);
    popNavigationRef.current = false;

    if (snapshot) {
      return restoreRouteSnapshot(snapshot);
    }

    // Layout effects run inside React's native transition update, before the
    // destination snapshot. Waiting for its animation shows the old scroll
    // position and then visibly jumps after the dissolve.
    scrollToTop();

    if (isMediaDetailPath(pathname)) {
      const stabilize = stabilizeScrollTop([0, 50, 150, 400]);
      return () => stabilize.cancel();
    }
  }, [pathname]);

  return null;
};

const RESTORE_ATTEMPT_MS = [
  0, 50, 100, 150, 250, 400, 600, 800, 1200, 1800, 2500,
];

const SCROLL_SETTLE_PX = 4;

/** How long the document must stop resizing before a restore is considered done. */
const RESIZE_QUIET_MS = 300;

/** Upper bound on watching late layout changes before forcing the restore. */
const MAX_RESTORE_WATCH_MS = 6000;

const isRestorePositionSettled = (
  snapshot: RouteSnapshot,
  options: {
    carouselsReady: boolean;
    revealOk: boolean;
    anchor: HTMLAnchorElement | null;
  },
) => {
  if (!options.carouselsReady || !options.revealOk) return false;

  // Prefer the saved card being on-screen. scrollIntoView can intentionally
  // drift from snapshot.scrollY when layout shifted under the spinner.
  if (snapshot.anchorHref) {
    if (!options.anchor) return false;
    const bounds = options.anchor.getBoundingClientRect();
    if (typeof snapshot.anchorViewportTop === "number") {
      return (
        Math.abs(bounds.top - snapshot.anchorViewportTop) <= SCROLL_SETTLE_PX
      );
    }
    return bounds.bottom > 0 && bounds.top < window.innerHeight;
  }

  return (
    Math.abs(window.scrollY - snapshot.scrollY) <= SCROLL_SETTLE_PX &&
    Math.abs(window.scrollX - snapshot.scrollX) <= SCROLL_SETTLE_PX
  );
};

type RestoreRouteSnapshotOptions = {
  onLanded?: () => void;
};

const restoreRouteSnapshot = (
  snapshot: RouteSnapshot,
  options: RestoreRouteSnapshotOptions = {},
) => {
  let cancelled = false;
  let landed = false;
  const timeouts: number[] = [];
  let rafId = 0;
  let settleRafId = 0;
  let revealed = false;
  let settledStreak = 0;
  let lastLayoutChangeAt = performance.now();

  // This restore owns the scroll position for the incoming route. Cancel any
  // scroll-to-top stabilization the detail page already queued and block new
  // ones until the anchor has landed.
  activeStabilize?.cancel();
  activeStabilize = null;
  restoreInProgress = true;

  // Apply the vertical position synchronously, inside React's native
  // transition update. Waiting for the first animation frame lets the browser
  // capture the destination at the top of the page, so the catalog is snapshotted
  // mis-scrolled and then visibly jumps back to the origin row after the
  // dissolve. The scheduled attempts below still refine carousel/anchor alignment.
  const html = document.documentElement;
  const previousScrollBehavior = html.style.scrollBehavior;
  html.style.scrollBehavior = "auto";
  window.scrollTo({
    top: snapshot.scrollY,
    left: snapshot.scrollX,
    behavior: "auto",
  });
  html.style.scrollBehavior = previousScrollBehavior;

  // Late-arriving rows (e.g. client-fetched "Because you watched") can change
  // the layout above the anchor long after the first restore attempt. Re-pin
  // the card whenever the document resizes, and only land once the layout has
  // been quiet for a moment.
  const layoutObserver = new ResizeObserver(() => {
    lastLayoutChangeAt = performance.now();
    if (!cancelled && !landed) {
      restore();
    }
  });
  layoutObserver.observe(document.documentElement);

  const removeUserListeners = () => {
    window.removeEventListener("wheel", onUserScrollIntent);
    window.removeEventListener("touchstart", onUserScrollIntent);
    window.removeEventListener("pointerdown", onUserScrollIntent);
  };

  const cancelDelayedRestore = () => {
    cancelled = true;
    restoreInProgress = false;
    layoutObserver.disconnect();
    if (rafId) window.cancelAnimationFrame(rafId);
    if (settleRafId) window.cancelAnimationFrame(settleRafId);
    for (const timeout of timeouts) window.clearTimeout(timeout);
  };

  const finishLanded = () => {
    if (cancelled || landed) return;
    landed = true;
    cancelDelayedRestore();
    removeUserListeners();
    options.onLanded?.();
  };

  const onUserScrollIntent = () => {
    finishLanded();
  };

  const restore = (isFinalAttempt = false) => {
    if (cancelled || landed) return;

    const anchor = findSnapshotAnchor(snapshot);
    const useAnchorOffset =
      anchor != null && typeof snapshot.anchorViewportTop === "number";

    // Without an anchor we can only restore the absolute offset. With one we
    // pin the card to its saved viewport position below, which tolerates rows
    // above it changing height as lazy content settles.
    if (!useAnchorOffset) {
      window.scrollTo({
        top: snapshot.scrollY,
        left: snapshot.scrollX,
        behavior: "auto",
      });
    }

    let carouselsReady = true;
    if (snapshot.pageCarouselScrolls?.length) {
      const rootCount = document.querySelectorAll(
        "[data-carousel-root]",
      ).length;
      if (rootCount === snapshot.pageCarouselScrolls.length) {
        restorePageCarouselScrolls(snapshot.pageCarouselScrolls);
      } else {
        carouselsReady = false;
      }
    }

    let revealOk = !snapshot.anchorHref;

    if (anchor) {
      const didReveal = revealCarouselItem(
        anchor,
        snapshot.carouselScrollProgress,
      );
      if (didReveal) revealed = true;

      const inCarousel = Boolean(anchor.closest("[data-carousel-root]"));
      revealOk = inCarousel ? didReveal : true;

      anchor.focus({ preventScroll: true });

      if (useAnchorOffset) {
        const delta =
          anchor.getBoundingClientRect().top - snapshot.anchorViewportTop!;
        if (Math.abs(delta) > SCROLL_SETTLE_PX) {
          window.scrollBy({ top: delta, left: 0, behavior: "auto" });
        }
      } else {
        const bounds = anchor.getBoundingClientRect();
        const offscreen =
          bounds.bottom <= 0 || bounds.top >= window.innerHeight;
        if (offscreen && (isFinalAttempt || revealed)) {
          anchor.scrollIntoView({ block: "center", inline: "nearest" });
        }
      }
    } else if (snapshot.anchorHref) {
      revealOk = false;
    }

    const settled = isRestorePositionSettled(snapshot, {
      carouselsReady,
      revealOk,
      anchor,
    });

    if (!settled) {
      settledStreak = 0;
      return;
    }

    // Hold until the position settles across consecutive attempts AND the
    // document has stopped resizing, so a late-loading row is corrected before
    // we stop watching. A watchdog below guarantees we still land eventually.
    settledStreak += 1;
    const layoutQuiet =
      performance.now() - lastLayoutChangeAt >= RESIZE_QUIET_MS;
    if (settledStreak < 2 || !layoutQuiet) return;

    // Let the browser paint once at the final restored position before cleanup.
    settleRafId = window.requestAnimationFrame(() => {
      settleRafId = window.requestAnimationFrame(() => {
        finishLanded();
      });
    });
  };

  const schedule = (delay: number, isFinal: boolean) => {
    if (delay === 0) {
      rafId = window.requestAnimationFrame(() => restore(isFinal));
      return;
    }
    timeouts.push(window.setTimeout(() => restore(isFinal), delay));
  };

  for (let i = 0; i < RESTORE_ATTEMPT_MS.length; i++) {
    schedule(RESTORE_ATTEMPT_MS[i]!, i === RESTORE_ATTEMPT_MS.length - 1);
  }

  // Watchdog: never keep the user waiting on a page that keeps resizing.
  timeouts.push(
    window.setTimeout(() => {
      if (!cancelled && !landed) {
        restore(true);
        finishLanded();
      }
    }, MAX_RESTORE_WATCH_MS),
  );

  window.addEventListener("wheel", onUserScrollIntent, { once: true });
  window.addEventListener("touchstart", onUserScrollIntent, { once: true });
  window.addEventListener("pointerdown", onUserScrollIntent, { once: true });

  return () => {
    cancelDelayedRestore();
    removeUserListeners();
    if (!landed) options.onLanded?.();
  };
};
