"use client";

import { useExclusiveViewTransitionName } from "@/lib/view-transitions/exclusive-name";
import { FRAMER_MEDIA_TRANSITION } from "@/lib/view-transitions/framer-transitions";
import { useViewTransitionMode } from "@/lib/view-transitions/use-view-transition-mode";
import { type ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { cn } from "@/lib/utils";

type CardSharedElementProps = {
  /** Stable morph id — only set on the one card being navigated from. */
  morphName: string | null | undefined;
  children: ReactNode;
  className?: string;
};

/**
 * Catalog card morph source. The shared name is claimed by exactly one card at
 * a time (via the active-instance store), and `useExclusiveViewTransitionName`
 * guarantees the browser never sees the name twice. The App Router drives the
 * surrounding transition.
 */
export function CardSharedElement({
  morphName,
  children,
  className,
}: CardSharedElementProps) {
  const mode = useViewTransitionMode();
  const reducedMotion = useReducedMotion();
  const nameRef = useExclusiveViewTransitionName(morphName);

  if (mode === "framer") {
    if (!morphName) {
      return className ? <div className={className}>{children}</div> : children;
    }

    return (
      <motion.div
        layoutId={reducedMotion ? undefined : morphName}
        className={cn(className)}
        transition={FRAMER_MEDIA_TRANSITION}
        data-vt-suppress-motion
      >
        {children}
      </motion.div>
    );
  }

  return (
    <div ref={nameRef} className={cn(className)} data-vt-suppress-motion>
      {children}
    </div>
  );
}

type MediaViewTransitionProps = {
  name: string | null | undefined;
  children: ReactNode;
  className?: string;
};

/** Detail-page morph target — the exclusive owner of its shared name. */
export function MediaViewTransition({
  name,
  children,
  className,
}: MediaViewTransitionProps) {
  const mode = useViewTransitionMode();
  const reducedMotion = useReducedMotion();
  const nameRef = useExclusiveViewTransitionName(name);

  if (mode === "framer") {
    if (!name) {
      return className ? <div className={className}>{children}</div> : children;
    }

    return (
      <motion.div
        layoutId={reducedMotion ? undefined : name}
        className={cn(className)}
        transition={FRAMER_MEDIA_TRANSITION}
        data-vt-suppress-motion
      >
        {children}
      </motion.div>
    );
  }

  return (
    <div ref={nameRef} className={cn(className)} data-vt-suppress-motion>
      {children}
    </div>
  );
}
