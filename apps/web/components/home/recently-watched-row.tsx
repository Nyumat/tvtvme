"use client";

import { RecentlyWatchedRowFallback } from "@/components/catalog/catalog-suspense-fallbacks";
import { CatalogHubRow } from "@/components/catalog/catalog-hub-row";
import { ContentRowHeader } from "@/components/content/content-row-header";
import {
  carouselItemClassName,
  useCatalogCardStyle,
} from "@/lib/catalog-card-presentation";
import { RecentlyWatchedCard } from "@/components/home/recently-watched-card";
import { CarouselItem } from "@/components/ui/carousel";
import { useContinueWatchingActions } from "@/hooks/use-continue-watching-actions";
import { usePersonalizedHome } from "@/hooks/use-personalized-home";
import { useRecentlyWatched } from "@/hooks/use-recently-watched";
import {
  continueWatchingTitleKey,
  filterDismissedContinueWatching,
  readContinueWatchingDismissals,
} from "@/lib/playback/continue-watching-dismiss";
import type { RecentlyWatchedScope } from "@/lib/playback/recently-watched";
import { useDepartingKeys } from "@/hooks/use-departing-keys";
import { contentRowActionLinkClassName } from "@/lib/content-row-action-link";
import { cn } from "@/lib/utils";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { useCallback, useEffect, useMemo, useRef, type ReactNode } from "react";

type RecentlyWatchedRowProps = {
  scope?: RecentlyWatchedScope;
  bleed?: boolean;
};

const CONTINUE_WATCHING_DEPART_MS = 200;

function ContinueWatchingSlide({
  exiting,
  onDeparted,
  className,
  children,
}: {
  exiting: boolean;
  onDeparted: () => void;
  className: string;
  children: ReactNode;
}) {
  const onDepartedRef = useRef(onDeparted);
  const departedRef = useRef(false);
  onDepartedRef.current = onDeparted;

  useEffect(() => {
    if (!exiting) {
      departedRef.current = false;
      return;
    }

    const timeout = window.setTimeout(() => {
      if (departedRef.current) return;
      departedRef.current = true;
      onDepartedRef.current();
    }, CONTINUE_WATCHING_DEPART_MS + 80);

    return () => window.clearTimeout(timeout);
  }, [exiting]);

  return (
    <CarouselItem
      className={cn(
        className,
        "transition-[flex-basis,padding,opacity] duration-200 ease-out motion-reduce:transition-none",
        exiting && "pointer-events-none overflow-hidden",
      )}
      style={exiting ? { flexBasis: 0, paddingLeft: 0, opacity: 0 } : undefined}
      onTransitionEnd={(event) => {
        if (!exiting || departedRef.current) return;
        if (event.target !== event.currentTarget) return;
        if (
          event.propertyName !== "flex-basis" &&
          event.propertyName !== "opacity" &&
          event.propertyName !== "padding-left"
        ) {
          return;
        }
        departedRef.current = true;
        onDepartedRef.current();
      }}
    >
      {children}
    </CarouselItem>
  );
}

export function RecentlyWatchedRow({
  scope = "all",
  bleed = false,
}: RecentlyWatchedRowProps) {
  const { status: sessionStatus } = useSession();
  const catalogCardStyle = useCatalogCardStyle();
  const personalized = usePersonalizedHome({
    enabled: scope === "all",
    section: "recentlyWatched",
  });
  const continueWatchingActions = useContinueWatchingActions();
  const dismissRevision = continueWatchingActions.dismissRevision;
  const usePersonalizedSource =
    scope === "all" && sessionStatus !== "loading" && personalized.isSignedIn;
  const scopedRecentlyWatched = useRecentlyWatched(scope, {
    enabled: !usePersonalizedSource,
  });

  const {
    items,
    isLoading,
    isSignedIn,
    markComplete,
    removeFromHistory,
    pendingCompleteKey,
  } = usePersonalizedSource
    ? {
        items: personalized.recentlyWatched,
        isLoading: personalized.isLoading,
        isSignedIn: personalized.isSignedIn,
        markComplete: continueWatchingActions.markComplete,
        removeFromHistory: continueWatchingActions.removeFromHistory,
        pendingCompleteKey: continueWatchingActions.pendingCompleteKey,
      }
    : {
        ...scopedRecentlyWatched,
        isLoading:
          scope === "all" && sessionStatus === "loading"
            ? true
            : scopedRecentlyWatched.isLoading,
      };

  const visibleItems = useMemo(
    () =>
      filterDismissedContinueWatching(items, readContinueWatchingDismissals()),
    [items, dismissRevision],
  );
  const visibleKeys = useMemo(
    () =>
      visibleItems.map((item) =>
        continueWatchingTitleKey(item.mediaType, item.contentId),
      ),
    [visibleItems],
  );
  const presentKeys = useMemo(
    () =>
      items.map((item) =>
        continueWatchingTitleKey(item.mediaType, item.contentId),
      ),
    [items],
  );
  const { exitingKeys, finishDeparture } = useDepartingKeys(
    visibleKeys,
    presentKeys,
  );
  const renderedItems = useMemo(() => {
    if (exitingKeys.size === 0) return visibleItems;
    const visibleKeySet = new Set(visibleKeys);
    return items.filter((item) => {
      const key = continueWatchingTitleKey(item.mediaType, item.contentId);
      return visibleKeySet.has(key) || exitingKeys.has(key);
    });
  }, [exitingKeys, items, visibleItems, visibleKeys]);
  const pauseCarouselResizeRef = useRef(false);
  pauseCarouselResizeRef.current = exitingKeys.size > 0;
  const watchResize = useCallback(() => !pauseCarouselResizeRef.current, []);

  if (isLoading) {
    return <RecentlyWatchedRowFallback bleed={bleed} />;
  }

  if (renderedItems.length === 0) {
    return null;
  }

  const watchlistAction = isSignedIn ? (
    <Link href="/watchlist" className={contentRowActionLinkClassName}>
      <span>Watchlist</span>
      <ChevronRight className="size-4" aria-hidden />
    </Link>
  ) : undefined;

  return (
    <CatalogHubRow
      ariaLabel="Continue watching"
      bleed={bleed}
      reveal
      watchResize={watchResize}
      header={
        <ContentRowHeader
          bleed={bleed}
          title="Continue Watching"
          action={watchlistAction}
        />
      }
    >
      {renderedItems.map((item, index) => {
        const key = continueWatchingTitleKey(item.mediaType, item.contentId);
        return (
          <ContinueWatchingSlide
            key={key}
            exiting={exitingKeys.has(key)}
            onDeparted={() => finishDeparture(key)}
            className={carouselItemClassName(catalogCardStyle)}
          >
            <RecentlyWatchedCard
              item={item}
              priority={index <= 2}
              isMarkCompletePending={pendingCompleteKey === key}
              onMarkComplete={() => markComplete(item)}
              onRemoveFromHistory={() => removeFromHistory(item)}
            />
          </ContinueWatchingSlide>
        );
      })}
    </CatalogHubRow>
  );
}

export function HomeRecentlyWatched() {
  return <RecentlyWatchedRow bleed scope="all" />;
}
