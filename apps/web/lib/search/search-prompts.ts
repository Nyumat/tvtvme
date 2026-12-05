import {
  mapMediaListToCanonicalCardsValue,
  type MappableMediaItem,
} from "@/lib/cards/mappers";
import type { CanonicalMediaCard } from "@/lib/domain/typings";
import {
  filterReleasedMovies,
  filterReleasedTvShows,
} from "@/lib/released-media";
import { tmdb } from "@/tmdb/api";

export interface SearchPromptsResponse {
  /** Trending titles shown as poster cards on the empty search surface. */
  trending: CanonicalMediaCard[];
}

const MAX_TRENDING = 12;

export async function buildSearchPrompts(): Promise<SearchPromptsResponse> {
  const [trendingMoviesRes, trendingTvRes] = await Promise.all([
    tmdb.trending.movie({ time: "day", page: "1" }),
    tmdb.trending.tv({ time: "day", page: "1" }),
  ]);

  const movies = filterReleasedMovies(trendingMoviesRes.results ?? []).map(
    (movie) => ({ ...movie, media_type: "movie" as const }),
  );
  const shows = filterReleasedTvShows(trendingTvRes.results ?? []).map(
    (show) => ({ ...show, media_type: "tv" as const }),
  );

  const trending = [...movies, ...shows]
    .filter((item) => item.poster_path)
    .sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))
    .slice(0, MAX_TRENDING);

  return {
    trending: mapMediaListToCanonicalCardsValue(
      trending as MappableMediaItem[],
    ),
  };
}
