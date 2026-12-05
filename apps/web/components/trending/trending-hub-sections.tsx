import { ContentReveal } from "@/components/layout/page-loading/content-reveal";
import {
  filterReleasedMovies,
  filterReleasedTvShows,
} from "@/lib/released-media";
import { getCachedTodayIsoDateUtc } from "@/lib/server/cached-catalog-calendar";
import { ContentRow } from "@/components/content/content-row";
import { IndexFeatureHero } from "@/components/catalog/index-feature-hero";
import { TrendCarousel } from "@/components/trend/trend-client";
import { pages } from "@/config/pages";
import type { MediaItem } from "@/lib/domain/typings";
import { prepareCatalogRowItemsForRsc } from "@/lib/server/prepare-catalog-row-items";
import {
  buildCatalogHubFeature,
  toMovieHubBackdrop,
} from "@/lib/server/catalog-hub-feature";
import type { CatalogHubFeature } from "@/lib/server/catalog-hub-feature";
import type { Movie, TvShow } from "@/tmdb/models";
import { tmdb } from "@/tmdb/api";

const toMediaItems = async <T extends Movie | TvShow>(
  items: T[],
  mediaType: "movie" | "tv",
) =>
  (await prepareCatalogRowItemsForRsc(
    items.map((item) => ({ ...item, media_type: mediaType })),
  )) as unknown as MediaItem[];

async function getTrendingMoviesDay() {
  const today = await getCachedTodayIsoDateUtc();
  const { results } = await tmdb.trending.movie({ time: "day", page: "1" });
  return filterReleasedMovies(results ?? [], today);
}

export async function getTrendingHubFeature(): Promise<CatalogHubFeature | null> {
  const movies = await getTrendingMoviesDay();

  return buildCatalogHubFeature({
    candidates: movies,
    mediaType: "movie",
    pick: (items) => items.find((item) => item.backdrop_path) ?? items[0],
    toBackdrop: toMovieHubBackdrop,
  });
}

export async function getTrendingHubAmbientBackdrop() {
  return (await getTrendingHubFeature())?.backdrop ?? null;
}

type TrendingFeatureHeroProps = {
  hubFeature: CatalogHubFeature | null;
};

export function TrendingFeatureHero({ hubFeature }: TrendingFeatureHeroProps) {
  if (!hubFeature?.item) return null;

  return (
    <IndexFeatureHero
      mediaType="movie"
      item={hubFeature.item}
      items={hubFeature.items}
      label="Trending now"
      priority
    />
  );
}

export async function TrendingMoviesSection() {
  const movies = await getTrendingMoviesDay();
  if (movies.length === 0) {
    return null;
  }

  return (
    <ContentReveal className="space-y-10">
      <ContentRow
        title={pages.trending.movie.title}
        href={pages.trending.movie.link}
        items={await toMediaItems(movies, "movie")}
        variant="ranked"
        bleed
      />
    </ContentReveal>
  );
}

export async function TrendingTvSection() {
  const today = await getCachedTodayIsoDateUtc();
  const { results: tvShowsRaw } = await tmdb.trending.tv({
    time: "day",
    page: "1",
  });
  const tvShows = filterReleasedTvShows(tvShowsRaw, today);
  if (tvShows.length === 0) {
    return null;
  }

  return (
    <ContentReveal className="space-y-10">
      <ContentRow
        title={pages.trending.tv.title}
        href={pages.trending.tv.link}
        items={await toMediaItems(tvShows, "tv")}
        variant="ranked"
        bleed
      />
    </ContentReveal>
  );
}

export async function TrendingPeopleSection() {
  const { results: people } = await tmdb.trending.people({
    time: "day",
    page: "1",
  });

  return (
    <ContentReveal>
      <TrendCarousel
        type="person"
        title={pages.trending.people.title}
        link={pages.trending.people.link}
        items={people ?? []}
        bleed
      />
    </ContentReveal>
  );
}
