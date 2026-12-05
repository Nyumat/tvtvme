"use client";

import {
  FRAMER_PAGE_TRANSITION,
  framerPageVariants,
} from "@/lib/view-transitions/framer-transitions";
import { useViewTransitionMode } from "@/lib/view-transitions/use-view-transition-mode";
import { useViewTransitionStore } from "@/lib/view-transitions/view-transition-store";
import { motion, useReducedMotion } from "framer-motion";
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { PageViewTransition } from "./page-view-transition";

const pathnameListeners = new Set<() => void>();
let historyPatched = false;
let pathnameNotificationQueued = false;

function schedulePathnameNotification() {
  if (pathnameNotificationQueued) return;
  pathnameNotificationQueued = true;
  // Next.js commits history in useInsertionEffect. Notify after the commit so
  // useSyncExternalStore never schedules a React update inside that effect.
  queueMicrotask(() => {
    pathnameNotificationQueued = false;
    pathnameListeners.forEach((listener) => listener());
  });
}

function ensureHistoryPathnameEvents() {
  if (historyPatched) return;
  historyPatched = true;
  const pushState = history.pushState;
  const replaceState = history.replaceState;
  history.pushState = function pushPathState(...args) {
    pushState.apply(this, args);
    schedulePathnameNotification();
  };
  history.replaceState = function replacePathState(...args) {
    replaceState.apply(this, args);
    schedulePathnameNotification();
  };
}

function subscribeToPathname(onStoreChange: () => void) {
  ensureHistoryPathnameEvents();
  pathnameListeners.add(onStoreChange);
  window.addEventListener("popstate", onStoreChange);
  return () => {
    pathnameListeners.delete(onStoreChange);
    window.removeEventListener("popstate", onStoreChange);
  };
}

/** `usePathname()` suspends in dev and the route fallback hid the page.
 * The server path matches hydration; history updates it after that. */
function useRenderedPathname(serverPathname: string) {
  return useSyncExternalStore(
    subscribeToPathname,
    () => window.location.pathname,
    () => serverPathname,
  );
}

/** The shared route boundary above this shell owns suspension. A boundary
 * here would reset with route content and commit a placeholder destination. */
export function FramerPageShell({
  pathname,
  children,
}: {
  pathname: string;
  children: ReactNode;
}) {
  const mode = useViewTransitionMode();
  const path = useRenderedPathname(pathname);
  return mode === "native" ? (
    <NativePageTransition pathname={path}>{children}</NativePageTransition>
  ) : (
    <FramerPageTransition pathname={path}>{children}</FramerPageTransition>
  );
}

function NativePageTransition({
  pathname,
  children,
}: {
  pathname: string;
  children: ReactNode;
}) {
  return <PageViewTransition key={pathname}>{children}</PageViewTransition>;
}

function FramerPageTransition({
  pathname,
  children,
}: {
  pathname: string;
  children: ReactNode;
}) {
  const reducedMotion = useReducedMotion();
  const mounted = useRef(false);
  const direction = useViewTransitionStore.getState().direction;

  useEffect(() => {
    mounted.current = true;
    useViewTransitionStore.getState().consumeDirection();
  }, [pathname]);

  // The App Router owns outgoing route lifetimes. Retaining its children in
  // AnimatePresence can render the new route inside the old shell, delay input,
  // and keep an outgoing media player alive. Animate only the current arrival.
  return (
    <motion.div
      key={pathname}
      custom={direction}
      variants={framerPageVariants}
      initial={mounted.current && !reducedMotion ? "initial" : false}
      animate="animate"
      transition={reducedMotion ? { duration: 0 } : FRAMER_PAGE_TRANSITION}
      className="flex min-h-0 flex-1 flex-col"
    >
      {children}
    </motion.div>
  );
}
