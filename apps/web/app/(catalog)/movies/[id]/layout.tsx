import {
  DetailRouteSearchParamsBoundary,
  type DetailRouteSearchParams,
} from "@/components/detail/detail-route-search-params-boundary";
import {
  DETAIL_CONTENT_CONTAINER_CLASS,
  DetailPageLoading,
} from "@/components/layout/page-loading/detail-page-loading";
import { MediaDetailLayout } from "@/components/media/media-server";
import { hydrateMovieDetailQueries } from "@/lib/prefetch-media-detail-queries";
import { getCachedMovieDetail } from "@/lib/media-detail-cache";
import {
  applyHeroBackdropOverride,
  getHeroBackdropOverrides,
} from "@/lib/flags/hero-backdrop-overrides-server";
import type { HeroBackdropOverridesConfig } from "@/lib/flags/hero-backdrop-overrides";
import { resolveTmdbMediaToAnilistId } from "@/lib/anime/cross-id-resolver";
import { applyCatalogHourCacheLife } from "@/lib/server/route-cache-life";
import type { MediaItem } from "@/lib/domain/typings";
import { isAnime } from "@/utils/anilist-helpers";
import { isUpcomingMovie } from "@/utils/movie-helpers";
import { createServerQueryClient } from "@/lib/server/server-query-client";
import { dehydrate } from "@tanstack/react-query";
import { HydrationBoundary } from "@tanstack/react-query";
import { notFound } from "next/navigation";
import { getSnapshotStaticMovieIds } from "@/lib/server/hub-snapshots";
import { Suspense, type ReactNode } from "react";

export const prefetch = "partial" as const;

export function generateStaticParams() {
  return getSnapshotStaticMovieIds().map((id) => ({
    id: String(id),
  }));
}

type Props = {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
};

type MovieDetailSearchParamsLayerProps = {
  children: ReactNode;
  movie: MediaItem;
  heroMovieBase: MediaItem;
  overrides: HeroBackdropOverridesConfig;
  numericMovieId: number;
  isUpcoming: boolean;
  search: DetailRouteSearchParams;
};

const MovieDetailSearchParamsLayer = async ({
  children,
  movie,
  heroMovieBase,
  overrides,
  numericMovieId,
  isUpcoming,
  search,
}: MovieDetailSearchParamsLayerProps) => {
  const queryAnilistId = search.anilistId;
  const shouldAutoResolveAnime = queryAnilistId === null && isAnime(movie);
  const anilistId =
    queryAnilistId ??
    (shouldAutoResolveAnime && Number.isInteger(numericMovieId)
      ? await resolveTmdbMediaToAnilistId(numericMovieId, "movie").catch(
          () => null,
        )
      : null);

  const heroMovie =
    queryAnilistId !== null
      ? applyHeroBackdropOverride(movie, overrides, {
          mediaType: "movie",
          tmdbId: Number.isInteger(numericMovieId) ? numericMovieId : null,
          anilistId: queryAnilistId,
        })
      : heroMovieBase;

  return (
    <MediaDetailLayout
      media={[heroMovie]}
      mediaType="movie"
      isUpcoming={isUpcoming}
      anilistId={anilistId}
      contentContainerClassName={DETAIL_CONTENT_CONTAINER_CLASS}
    >
      <div className="mt-4">{children}</div>
    </MediaDetailLayout>
  );
};

type CachedMovieDetailLayoutData = {
  movie: MediaItem;
  heroMovieBase: MediaItem;
  overrides: HeroBackdropOverridesConfig;
  numericMovieId: number;
  isUpcoming: boolean;
};

const MOVIE_DETAIL_UNAVAILABLE = "MovieDetailUnavailableError";

/**
 * `notFound()` inside `"use cache"` is stored for `cacheLife("hours")`.
 * A transient TMDB miss then replays the catalog 404 while `generateMetadata`
 * (outside this cache) still shows the real title. Throw instead so the miss
 * is not stored; the caller turns it into `notFound()`.
 */
const unavailableMovieDetail = (id: string): never => {
  const error = new Error(`Movie detail unavailable: ${id}`);
  error.name = MOVIE_DETAIL_UNAVAILABLE;
  throw error;
};

const isUnavailableMovieDetail = (error: unknown): boolean =>
  error instanceof Error && error.name === MOVIE_DETAIL_UNAVAILABLE;

async function loadCachedMovieDetailLayout(
  id: string,
): Promise<CachedMovieDetailLayoutData> {
  "use cache";
  applyCatalogHourCacheLife();

  const [movie, overrides] = await Promise.all([
    getCachedMovieDetail(id),
    getHeroBackdropOverrides(),
  ]);

  if (!movie || !("title" in movie)) {
    throw unavailableMovieDetail(id);
  }

  const numericMovieId = Number.parseInt(id, 10);
  const isUpcoming = isUpcomingMovie(movie);
  const heroMovieBase = applyHeroBackdropOverride(movie, overrides, {
    mediaType: "movie",
    tmdbId: Number.isInteger(numericMovieId) ? numericMovieId : null,
    anilistId: null,
  });

  return {
    movie,
    heroMovieBase,
    overrides,
    numericMovieId,
    isUpcoming,
  };
}

async function MovieDetailLayoutContent({
  children,
  id,
  search,
}: {
  children: ReactNode;
  id: string;
  search: DetailRouteSearchParams;
}) {
  let cached: CachedMovieDetailLayoutData;
  try {
    cached = await loadCachedMovieDetailLayout(id);
  } catch (error) {
    if (isUnavailableMovieDetail(error)) {
      notFound();
    }
    throw error;
  }

  const queryClient = await createServerQueryClient();
  await hydrateMovieDetailQueries(queryClient, id, cached.movie);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <MovieDetailSearchParamsLayer
        movie={cached.movie}
        heroMovieBase={cached.heroMovieBase}
        overrides={cached.overrides}
        numericMovieId={cached.numericMovieId}
        isUpcoming={cached.isUpcoming}
        search={search}
      >
        {children}
      </MovieDetailSearchParamsLayer>
    </HydrationBoundary>
  );
}

async function MovieDetailLayoutGate({
  params,
  children,
}: {
  params: Promise<{ id: string }>;
  children: ReactNode;
}) {
  const { id } = await params;

  return (
    <DetailRouteSearchParamsBoundary
      fallback={<DetailPageLoading mediaType="movie" />}
    >
      {(search) => (
        <MovieDetailLayoutContent id={id} search={search}>
          {children}
        </MovieDetailLayoutContent>
      )}
    </DetailRouteSearchParamsBoundary>
  );
}

export default function MovieDetailLayout(props: Props) {
  return (
    <MovieDetailLayoutGate params={props.params}>
      {props.children}
    </MovieDetailLayoutGate>
  );
}
