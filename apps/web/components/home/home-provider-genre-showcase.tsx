"use client";

import { CatalogCarouselTileSkeleton } from "@/components/catalog/catalog-card-skeletons";
import {
  CatalogHubRow,
  CatalogHubRowToolbar,
} from "@/components/catalog/catalog-hub-row";
import {
  MoviesSeriesTabs,
  type CatalogMediaKind,
} from "@/components/catalog/catalog-genre-rail";
import {
  ProviderWatchSelect,
  type ProviderWatchBrand,
} from "@/components/provider/provider-watch-select";
import { MovieCard } from "@/components/movie/movie-card";
import { TvCard } from "@/components/tv/tv-card";
import { CarouselItem } from "@/components/ui/carousel";
import { Button } from "@/components/ui/button";
import { TabViewTransition } from "@/components/view-transitions/tab-view-transition";
import {
  carouselItemClassName,
  useCatalogCardStyle,
} from "@/lib/catalog-card-presentation";
import {
  fetchProviderPopularItems,
  providerPopularCacheKey,
  readProviderPopularCache,
  writeProviderPopularCache,
  type ProviderPopularCacheKey,
} from "@/lib/client/provider-popular-cache";
import type { MediaItem } from "@/lib/domain/typings";
import type { MovieWithMediaType, TvShowWithMediaType } from "@/tmdb/models";
import { runTabViewTransition } from "@/lib/view-transitions/tab-transition";
import { useCallback, useEffect, useState } from "react";

export function HomeProviderGenreShowcase({
  providers,
  defaultProviderId,
  initialItemsByKey = {},
}: {
  providers: ProviderWatchBrand[];
  defaultProviderId: number;
  initialItemsByKey?: Partial<Record<ProviderPopularCacheKey, MediaItem[]>>;
}) {
  const [providerId, setProviderId] = useState(String(defaultProviderId));
  const [mediaKind, setMediaKind] = useState<CatalogMediaKind>("movie");
  const [errorKey, setErrorKey] = useState<ProviderPopularCacheKey | null>(
    null,
  );
  const [retryAttempt, setRetryAttempt] = useState(0);
  const [itemsByKey, setItemsByKey] = useState<
    Partial<Record<ProviderPopularCacheKey, MediaItem[]>>
  >(() => {
    for (const [key, items] of Object.entries(initialItemsByKey)) {
      if (items?.length) {
        writeProviderPopularCache(key as ProviderPopularCacheKey, items);
      }
    }
    return { ...initialItemsByKey };
  });
  const mergeItems = useCallback(
    (key: ProviderPopularCacheKey, items: MediaItem[]) => {
      setItemsByKey((current) => ({ ...current, [key]: items }));
      setErrorKey((current) => (current === key ? null : current));
    },
    [],
  );

  const prefetchProvider = useCallback(
    (targetProviderId: string, kind: CatalogMediaKind = mediaKind) => {
      const key = providerPopularCacheKey(targetProviderId, kind);
      const cached = readProviderPopularCache(key);
      if (cached) {
        mergeItems(key, cached);
        return;
      }

      void fetchProviderPopularItems(targetProviderId, kind)
        .then((items) => {
          mergeItems(key, items);
        })
        .catch(() => undefined);
    },
    [mediaKind, mergeItems],
  );

  // Load only the visible provider+kind. The fetch layer dedupes + caches, and we
  // deliberately avoid AbortController: StrictMode remounts were aborting the
  // shared in-flight request and forcing a duplicate ("(canceled)" network spam).
  // Other providers warm only the active kind on hover/focus.
  useEffect(() => {
    const key = providerPopularCacheKey(providerId, mediaKind);
    setErrorKey(null);
    const cached = readProviderPopularCache(key);
    if (cached) {
      mergeItems(key, cached);
      return;
    }

    let cancelled = false;
    void fetchProviderPopularItems(providerId, mediaKind)
      .then((items) => {
        if (!cancelled) {
          mergeItems(key, items);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setErrorKey(key);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [mediaKind, mergeItems, providerId, retryAttempt]);

  const catalogCardStyle = useCatalogCardStyle();
  const activeKey = providerPopularCacheKey(providerId, mediaKind);
  const items = itemsByKey[activeKey];
  const hasError = errorKey === activeKey;
  const isCarouselLoading = items === undefined && !hasError;
  const itemClassName = carouselItemClassName(catalogCardStyle);

  const handleProviderChange = (nextProviderId: string) => {
    if (nextProviderId === providerId) {
      return;
    }
    setProviderId(nextProviderId);
  };

  const handleMediaKindChange = (nextKind: CatalogMediaKind) => {
    if (nextKind === mediaKind) {
      return;
    }
    runTabViewTransition(() => setMediaKind(nextKind));
  };

  const activeProviderName =
    providers.find((provider) => String(provider.id) === providerId)?.name ??
    "provider";

  const carouselItems =
    mediaKind === "movie"
      ? ((items ?? []) as MovieWithMediaType[])
      : ((items ?? []) as TvShowWithMediaType[]);

  return (
    <TabViewTransition activeKey={mediaKind}>
      <CatalogHubRow
        ariaLabel={`Popular on ${activeProviderName}`}
        bleed
        busy={isCarouselLoading}
        header={
          <CatalogHubRowToolbar
            bleed
            toolbar
            heading={
              <div className="flex min-w-0 items-baseline gap-2">
                <h2 className="shrink-0 text-xl font-semibold tracking-tight text-foreground md:text-2xl">
                  Only on
                </h2>
                <ProviderWatchSelect
                  providers={providers}
                  value={providerId}
                  onValueChange={handleProviderChange}
                  onProviderPrefetch={prefetchProvider}
                  large
                />
              </div>
            }
            trailing={
              <MoviesSeriesTabs
                value={mediaKind}
                onChange={handleMediaKindChange}
              />
            }
          />
        }
      >
        {hasError && (
          <CarouselItem className="basis-full">
            <div
              role="status"
              className="flex items-center gap-2 py-6 text-muted-foreground"
            >
              <p>Couldn’t load titles.</p>
              <Button
                variant="ghost"
                onClick={() => {
                  setErrorKey(null);
                  setRetryAttempt((attempt) => attempt + 1);
                }}
              >
                Retry
              </Button>
            </div>
          </CarouselItem>
        )}
        {!isCarouselLoading && !hasError && carouselItems.length === 0 && (
          <CarouselItem className="basis-full">
            <p role="status" className="py-6 text-muted-foreground">
              No titles available.
            </p>
          </CarouselItem>
        )}
        {isCarouselLoading
          ? Array.from({ length: 6 }).map((_, index) => (
              <CarouselItem key={index} className={itemClassName}>
                <CatalogCarouselTileSkeleton style={catalogCardStyle} />
              </CarouselItem>
            ))
          : carouselItems.map((item, index) => (
              <CarouselItem
                key={`${providerId}-${mediaKind}-${item.id}-${index}`}
                className={itemClassName}
              >
                {mediaKind === "movie" ? (
                  <MovieCard {...item} />
                ) : (
                  <TvCard {...item} />
                )}
              </CarouselItem>
            ))}
      </CatalogHubRow>
    </TabViewTransition>
  );
}
