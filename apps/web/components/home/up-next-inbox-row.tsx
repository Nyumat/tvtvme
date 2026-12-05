"use client";

import { RecentlyWatchedRowFallback } from "@/components/catalog/catalog-suspense-fallbacks";
import { HomeWideCarouselRow } from "@/components/home/home-wide-carousel-row";
import { RecentlyWatchedCard } from "@/components/home/recently-watched-card";
import { usePersonalizedHome } from "@/hooks/use-personalized-home";
import type { PersonalizedUpNextItem } from "@/lib/personalization/personalized-home-client";
import type { PersonalizedHomeData } from "@/lib/personalization/personalized-home-types";

export function UpNextInboxRow({
  initialData,
}: {
  initialData?: PersonalizedHomeData;
}) {
  const {
    upNext: items,
    isLoading,
    isError,
    isSignedIn,
  } = usePersonalizedHome({ section: "upNext", initialData });

  if (!isSignedIn) {
    return null;
  }

  // Preserve the row's height on failure so the rows below don't jump.
  if (isLoading || isError) {
    return <RecentlyWatchedRowFallback bleed />;
  }

  if (items.length === 0) {
    return null;
  }

  return (
    <HomeWideCarouselRow<PersonalizedUpNextItem>
      ariaLabel="Up Next"
      title="Up Next"
      description="Pick up the next episode of the shows you are watching"
      actionHref="/watchlist"
      actionLabel="Watchlist"
      items={items}
      getItemKey={(item) => `${item.contentId}-${item.upNextHref}`}
      renderItem={(item, index) => (
        <RecentlyWatchedCard
          item={item}
          priority={index <= 2}
          showProgress={false}
          playAriaLabel={`Play next episode of ${item.title}`}
          episodeInfo={item.episodeInfo}
          linkHref={item.upNextHref}
          showUnwatchedCount
        />
      )}
    />
  );
}
