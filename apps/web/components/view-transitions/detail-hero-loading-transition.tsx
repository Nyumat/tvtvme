"use client";

import {
  getMediaViewTransitionName,
  useActiveMediaTransitionStore,
} from "@/hooks/use-media-view-transition-name";
import { MediaViewTransition } from "@/components/view-transitions/media-view-transition";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/**
 * Keeps a shared-element target on the detail loading skeleton so card→hero
 * morphs work even when the route suspends before real content is ready.
 *
 * The destination name is taken from the pending navigation first: while the
 * route is suspended, `usePathname` can still report the outgoing route, which
 * would leave the incoming snapshot with no morph partner.
 */
export function DetailHeroLoadingTransition({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const pathname = usePathname();
  const pendingSharedName = useActiveMediaTransitionStore(
    (state) => state.pendingSharedName,
  );
  const name = pendingSharedName ?? getMediaViewTransitionName(pathname);

  return (
    <MediaViewTransition name={name} className={className}>
      {children}
    </MediaViewTransition>
  );
}
