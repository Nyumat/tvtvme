"use client";

import { CardSharedElement } from "@/components/view-transitions/media-view-transition";
import { useMediaViewTransitionName } from "@/hooks/use-media-view-transition-name";
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

type CastPersonLinkProps = Omit<ComponentProps<typeof Link>, "href"> & {
  href: string;
  children: ReactNode;
};

/** Cast/person link with shared profile morph into person detail pages. */
export function CastPersonLink({
  href,
  children,
  prefetch = true,
  onPointerDown,
  onFocus,
  onBlur,
  ...props
}: CastPersonLinkProps) {
  const {
    morphName,
    instanceId,
    activateForNavigation,
    activateForNavigationSync,
    deactivate,
  } = useMediaViewTransitionName(href);

  return (
    <Link
      href={href}
      prefetch={prefetch}
      data-vt-instance-id={instanceId}
      onPointerDown={(event) => {
        activateForNavigationSync();
        onPointerDown?.(event);
      }}
      onFocus={(event) => {
        activateForNavigation();
        onFocus?.(event);
      }}
      onBlur={(event) => {
        deactivate();
        onBlur?.(event);
      }}
      {...props}
    >
      <CardSharedElement morphName={morphName} className="block size-full">
        {children}
      </CardSharedElement>
    </Link>
  );
}
