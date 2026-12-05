import "server-only";

import type { IndexFeatureHeroItem } from "@/components/catalog/index-feature-hero";
import { pickHeroBackdropPath } from "@/lib/catalog-hub-backdrop";
import { tmdb, type WithImages } from "@/tmdb/api";
import type { Image, MovieDetails, TvShowDetails } from "@/tmdb/models";
import {
  getCachedTmdbResponse,
  tmdbMovieCacheTag,
  tmdbTvCacheTag,
} from "@/lib/server/tmdb-response-cache";

export type TmdbIndexHeroMediaType = "movie" | "tv";

const selectLogo = (logos: Image[] | undefined) =>
  logos?.find((logo) => logo.iso_639_1 === "en") ?? logos?.[0];

const mapMovieHubFeatureItem = (
  detail: MovieDetails & WithImages,
): IndexFeatureHeroItem => ({
  id: detail.id,
  title: detail.title,
  overview: detail.overview,
  backdrop_path: pickHeroBackdropPath(detail),
  poster_path: detail.poster_path,
  vote_average: detail.vote_average,
  release_date: detail.release_date,
  runtime: detail.runtime,
  genre_ids: detail.genres.map((genre) => genre.id),
  genres: detail.genres,
  logo: selectLogo(detail.images?.logos),
  media_type: "movie",
});

const mapTvHubFeatureItem = (
  detail: TvShowDetails & WithImages,
): IndexFeatureHeroItem => ({
  id: detail.id,
  name: detail.name,
  overview: detail.overview,
  backdrop_path: pickHeroBackdropPath(detail),
  poster_path: detail.poster_path,
  vote_average: detail.vote_average,
  first_air_date: detail.first_air_date,
  number_of_seasons: detail.number_of_seasons,
  genre_ids: detail.genres.map((genre) => genre.id),
  genres: detail.genres,
  logo: selectLogo(detail.images?.logos),
  media_type: "tv",
});

export const enrichTmdbIndexHeroItem = async (
  featured: IndexFeatureHeroItem,
  mediaType: TmdbIndexHeroMediaType,
): Promise<IndexFeatureHeroItem> => {
  try {
    if (mediaType === "movie") {
      const detail = await getCachedTmdbResponse({
        cacheKey: `tmdb:movie:${featured.id}:hero:images`,
        tags: [tmdbMovieCacheTag(featured.id)],
        memoryFallback: true,
        revalidateSeconds: 3600,
        load: () =>
          tmdb.movie.detail<WithImages>({ id: featured.id, append: "images" }),
      });
      return mapMovieHubFeatureItem(detail);
    }

    const detail = await getCachedTmdbResponse({
      cacheKey: `tmdb:tv:${featured.id}:hero:images`,
      tags: [tmdbTvCacheTag(featured.id)],
      memoryFallback: true,
      revalidateSeconds: 3600,
      load: () =>
        tmdb.tv.detail<WithImages>({ id: featured.id, append: "images" }),
    });
    return mapTvHubFeatureItem(detail);
  } catch {
    return featured;
  }
};
