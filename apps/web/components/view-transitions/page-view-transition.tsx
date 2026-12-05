"use client";

import { ViewTransition, type ReactNode } from "react";

const PAGE_TRANSITION_CLASSES = {
  "nav-forward": "nav-forward",
  "nav-back": "nav-back",
  "nav-lateral": "nav-lateral",
  "nav-query": "nav-query",
  default: "nav-lateral",
} as const;

/** Same-route search and filter navigations crossfade. Everything else, including
 * Suspense reveals, must not: React falls back to `default` when no transition
 * type is set, and a page snapshot replaces the live player chrome. */
export const PAGE_UPDATE_TRANSITION = {
  "nav-query": "nav-query",
  default: "none",
} as const;

/**
 * Native View Transition page wrapper. Only mounted by `FramerPageShell` in
 * native mode; CSS handles reduced motion and Framer handles unsupported
 * browsers so nested page content is never double-animated.
 */
export function PageViewTransition({ children }: { children: ReactNode }) {
  return (
    <ViewTransition
      enter={PAGE_TRANSITION_CLASSES}
      exit={PAGE_TRANSITION_CLASSES}
      update={PAGE_UPDATE_TRANSITION}
      default="none"
    >
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </ViewTransition>
  );
}
