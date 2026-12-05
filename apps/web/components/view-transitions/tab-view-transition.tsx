"use client";

import { runTabViewTransition } from "@/lib/view-transitions/tab-transition";
import {
  FRAMER_MEDIA_TRANSITION,
  FRAMER_PAGE_TRANSITION,
} from "@/lib/view-transitions/framer-transitions";
import { useViewTransitionMode } from "@/lib/view-transitions/use-view-transition-mode";
import { cn } from "@/lib/utils";
import { motion, useReducedMotion } from "framer-motion";
import { useId, ViewTransition, type ReactNode } from "react";

type TabViewTransitionProps = {
  children: ReactNode;
  activeKey: string;
  className?: string;
};

const tabPanelTransition = {
  "tab-forward": "tab-forward",
  default: "none",
} as const;

const tabIndicatorTransition = {
  "tab-forward": "tab-indicator",
  default: "none",
} as const;

/** view-transition-name must be a valid custom-ident; useId can contain ":" or
 * "«»" delimiters, so strip everything but identifiers. The id keeps the name
 * unique across the tab groups on a page. */
const sanitizeTransitionId = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, "");

export function tabIndicatorTransitionName(id: string): string {
  return `media-kind-indicator-${sanitizeTransitionId(id)}`;
}

/**
 * Same-route content swap (Next view-transitions guide, "Crossfade content
 * within the same route"). `key={activeKey}` turns the swap into an exit/enter
 * pair and `name` gives the pair an identity, so React crossfades old into new
 * instead of updating in place. The `tab-forward` transition type picks the
 * crossfade CSS; `default="none"` keeps it quiet during unrelated transitions.
 * Callers must run the state change through `runTabViewTransition` so it happens
 * inside a transition.
 */
export function TabViewTransition({
  children,
  activeKey,
  className,
}: TabViewTransitionProps) {
  const mode = useViewTransitionMode();
  const reducedMotion = useReducedMotion();
  const reactId = useId();
  const name = `tab-panel-${sanitizeTransitionId(reactId)}`;

  if (mode === "framer") {
    return (
      <motion.div
        key={activeKey}
        initial={reducedMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={reducedMotion ? { duration: 0 } : FRAMER_PAGE_TRANSITION}
        className={cn(className)}
        data-tab-panel={activeKey}
      >
        {children}
      </motion.div>
    );
  }

  return (
    <ViewTransition
      key={activeKey}
      name={name}
      share={tabPanelTransition}
      enter={tabPanelTransition}
      default="none"
    >
      <div className={cn(className)} data-tab-panel={activeKey}>
        {children}
      </div>
    </ViewTransition>
  );
}

/**
 * The moving tab underline. Sharing one `view-transition-name` between the
 * outgoing and incoming indicators lets the browser morph the pill from the old
 * tab to the new one instead of snapping it. `share` assigns the `tab-indicator`
 * class for the morph; `default="none"` keeps it out of unrelated transitions.
 *
 * Browsers without the native API use a Framer shared-layout morph instead
 * (`LayoutGroup` is mounted by `ViewTransitionProvider` in that mode).
 */
export function TabIndicatorViewTransition({
  name,
  className,
}: {
  name: string;
  className?: string;
}) {
  const mode = useViewTransitionMode();
  const reducedMotion = useReducedMotion();

  if (mode === "framer") {
    return (
      <motion.span
        layoutId={reducedMotion ? undefined : name}
        className={cn(className)}
        transition={FRAMER_MEDIA_TRANSITION}
        data-vt-suppress-motion
      />
    );
  }

  return (
    <ViewTransition name={name} share={tabIndicatorTransition} default="none">
      <span className={cn(className)} />
    </ViewTransition>
  );
}

export function withTabViewTransition<T extends string>(
  activeKey: T,
  onChange: (value: T) => void,
) {
  return (value: T) => {
    if (value === activeKey) return;
    runTabViewTransition(() => onChange(value));
  };
}
