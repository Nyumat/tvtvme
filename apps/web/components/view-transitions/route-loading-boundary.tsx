"use client";

import { useActiveMediaTransitionStore } from "@/hooks/use-media-view-transition-name";
import { isMediaDetailPath } from "@/lib/view-transitions/route-intent";
import { DetailPageLoading } from "@/components/layout/page-loading/detail-page-loading";
import { HomePageLoading } from "@/components/layout/page-loading/home-page-loading";
import { SearchPageShell } from "@/components/search/search-page-shell";
import { usePathname } from "next/navigation";
import { registerNavigationActivity } from "@/lib/navigation/navigation-activity";
import { Suspense, useEffect, useTransition, type ReactNode } from "react";
import { RouteActivityLine } from "./route-activity-line";

function RouteLoadingFallback({ showActivity }: { showActivity: boolean }) {
  const pathname = usePathname();
  const pendingSharedName = useActiveMediaTransitionStore(
    (state) => state.pendingSharedName,
  );

  if (pathname === "/search") {
    return <SearchPageShell />;
  }

  return (
    <>
      {showActivity && <RouteActivityLine />}
      {pendingSharedName || isMediaDetailPath(pathname) ? (
        <DetailPageLoading />
      ) : pathname === "/" ? (
        <HomePageLoading />
      ) : (
        <div className="min-h-48" />
      )}
    </>
  );
}

/** The only primary page boundary. Keep it outside keyed route animations. */
export function RouteLoadingBoundary({ children }: { children: ReactNode }) {
  const [isPending, startNavigation] = useTransition();

  useEffect(
    () => registerNavigationActivity(startNavigation),
    [startNavigation],
  );

  return (
    <>
      {isPending && <RouteActivityLine />}
      <Suspense fallback={<RouteLoadingFallback showActivity={!isPending} />}>
        {children}
      </Suspense>
    </>
  );
}
