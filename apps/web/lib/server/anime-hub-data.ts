import "server-only";

import type { AnimeSeasonContext } from "@/lib/anime-season";
import {
  ANILIST_ENDPOINT,
  buildAniListUrl,
  type AniListMedia,
  type AniListSearchParams,
} from "@/lib/anilist-shared";
import { getRequestAnimeSeasonContext } from "@/lib/server/anime-season-request";
import {
  enrichAniListHubRow,
  enrichAniListMediaItemsFast,
  enrichAniListMediaItemsLightweight,
} from "@/lib/anilist-tmdb";
import { isHiddenAniListListing } from "@/lib/catalog/hidden-catalog-listing";
import { isoDateToAniListFuzzyDateInt } from "@/lib/released-media";
import { fetchEffect, readJson, runEffect } from "@/lib/effect";
import {
  getCachedRollingYearDateRangeUtc,
  getCachedTodayIsoDateUtc,
} from "@/lib/server/cached-catalog-calendar";
import { connection } from "next/server";
import { withDevelopmentDataCache } from "@/lib/server/development-data-cache";
import { getCachedTmdbResponse } from "@/lib/server/tmdb-response-cache";
import { cache } from "react";

export const ANIME_HOME_REVALIDATE_SECONDS = 3600;
const ANIME_ROW_PAGE_SIZE = 24;
const SEASON_ROW_TARGET = 24;
const ANIME_HUB_FETCH_TIMEOUT_MS = 12_000;
const ANIME_HUB_GENRE_BATCH_SIZE = 4;
const ANIME_HUB_CACHE_VERSION = "v22";

/** Genre rows on the anime hub — AniList genre names, display order. */
export const ANIME_HUB_GENRES = [
  "Action",
  "Supernatural",
  "Comedy",
  "Adventure",
  "Fantasy",
  "Romance",
  "Sci-Fi",
  "Horror",
  "Slice of Life",
  "Drama",
  "Mystery",
  "Sports",
] as const;

export type AnimeHubLinks = {
  trending: string;
  popular: string;
  airing: string;
  topRated: string;
  movies: string;
  genre: (name: string, format?: string) => string;
};

type AnimeHubBatchResponse = {
  data?: Record<string, { media?: AniListMedia[] } | undefined>;
  errors?: Array<{ message: string }>;
};

const ANILIST_HUB_MEDIA_FIELDS = `
  id
  title {
    romaji
    english
    native
  }
  type
  format
  description(asHtml: false)
  seasonYear
  coverImage {
    large
    extraLarge
  }
  bannerImage
  genres
  averageScore
  popularity
  isAdult
  startDate {
    year
    month
    day
  }
  trailer {
    id
    site
  }
`;

const hubPageField = (alias: string, args: string, isAdult = false) => `
  ${alias}: Page(page: 1, perPage: $perPage) {
    media(type: ANIME, ${args}, isAdult: ${isAdult}) {
      ${ANILIST_HUB_MEDIA_FIELDS}
    }
  }
`;

const filterHubRow = (items: AniListMedia[]) =>
  items
    .filter((item) => !isHiddenAniListListing(item))
    .slice(0, SEASON_ROW_TARGET);

const buildHubRowQuery = (mediaArgs: string, isAdult: boolean) => {
  const variableDefs = ["$perPage: Int!"];
  if (/\$season\b/.test(mediaArgs)) {
    variableDefs.push("$season: MediaSeason!", "$seasonYear: Int!");
  }
  if (/\$genre\b/.test(mediaArgs)) {
    variableDefs.push("$genre: [String]");
  }
  if (/\$startDateGreater\b/.test(mediaArgs)) {
    variableDefs.push(
      "$startDateGreater: FuzzyDateInt",
      "$startDateLesser: FuzzyDateInt",
    );
  }

  return `
    query AnimeHubRow(${variableDefs.join(", ")}) {
      row: Page(page: 1, perPage: $perPage) {
        media(type: ANIME, ${mediaArgs}, isAdult: ${isAdult}) {
          ${ANILIST_HUB_MEDIA_FIELDS}
        }
      }
    }
  `;
};

const fetchAniListHubBatch = async (
  query: string,
  variables: Record<string, unknown>,
): Promise<AnimeHubBatchResponse> => {
  const aliases = Array.from(
    query.matchAll(/(\w+): Page\(/g),
    (match) => match[1],
  );
  return getCachedTmdbResponse({
    cacheKey: `anime-hub:${ANIME_HUB_CACHE_VERSION}:${query}:${JSON.stringify(variables)}`,
    tags: ["anilist:anime-hub"],
    revalidateSeconds: ANIME_HOME_REVALIDATE_SECONDS,
    cacheResult: (payload) =>
      aliases.length > 0 &&
      aliases.every((alias) => {
        const media = payload.data?.[alias]?.media;
        return Array.isArray(media) && media.length > 0;
      }),
    load: () => fetchAniListHubBatchUncached(query, variables),
  });
};

const fetchAniListHubBatchUncached = async (
  query: string,
  variables: Record<string, unknown>,
): Promise<AnimeHubBatchResponse> => {
  const response = await runEffect(
    fetchEffect({
      service: "anilist",
      input: ANILIST_ENDPOINT,
      timeoutMs: ANIME_HUB_FETCH_TIMEOUT_MS,
      init: {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify({ query, variables }),
        // GraphQL failures can have HTTP 200. Cache only after checking the body.
        cache: "no-store",
      },
    }),
  );

  if (!response.ok) {
    throw new Error(
      `AniList hub request failed with status ${response.status}`,
    );
  }

  const payload = await runEffect(
    readJson<AnimeHubBatchResponse>("anilist", response),
  );
  if (payload.errors?.length) {
    throw new Error(payload.errors.map((error) => error.message).join("; "));
  }

  return payload;
};

const fetchHubRowRaw = async (
  mediaArgs: string,
  {
    isAdult = false,
    perPage = ANIME_ROW_PAGE_SIZE,
    variables = {},
  }: {
    isAdult?: boolean;
    perPage?: number;
    variables?: Record<string, unknown>;
  } = {},
): Promise<AniListMedia[]> => {
  const query = buildHubRowQuery(mediaArgs, isAdult);

  const payload = await fetchAniListHubBatch(query, {
    perPage,
    ...variables,
  });

  return filterHubRow(payload.data?.row?.media ?? []);
};

const safeFetchHubRowRaw = async (
  mediaArgs: string,
  options?: {
    isAdult?: boolean;
    perPage?: number;
    variables?: Record<string, unknown>;
  },
): Promise<AniListMedia[]> => {
  try {
    return await fetchHubRowRaw(mediaArgs, options);
  } catch {
    return [];
  }
};

const seasonQueryVariables = (season: AnimeSeasonContext) => ({
  season: season.featuredSeason,
  seasonYear: season.featuredYear,
});

const hasHubMedia = (items: AniListMedia[]) => items.length > 0;

const hasHubGenreBatch = (rows: AniListMedia[][]) =>
  rows.length > 0 && rows.every((row) => row.length > 0);

const withStableHubRowCache = (
  key: string,
  load: () => Promise<AniListMedia[]>,
) =>
  cache(() =>
    withDevelopmentDataCache({
      key,
      load,
      cacheResult: hasHubMedia,
    }),
  );

const withSeasonHubRowCache = (
  key: string,
  load: (season: AnimeSeasonContext) => Promise<AniListMedia[]>,
) =>
  cache(async () => {
    const season = await getRequestAnimeSeasonContext();
    return withDevelopmentDataCache({
      key: `${key}:${season.featuredSeason}:${season.featuredYear}`,
      load: () => load(season),
      cacheResult: hasHubMedia,
    });
  });

/** Rolling-window rows keyed by UTC day — opts in at request time. */
const withDailyHubRowCache = (
  key: string,
  load: () => Promise<AniListMedia[]>,
) =>
  cache(async () => {
    await connection();
    const day = await getCachedTodayIsoDateUtc();
    return withDevelopmentDataCache({
      key: `${key}:${day}`,
      load,
      cacheResult: hasHubMedia,
    });
  });

const withStableHubGenreBatchCache = (
  key: string,
  load: () => Promise<AniListMedia[][]>,
) =>
  cache(() =>
    withDevelopmentDataCache({
      key,
      load,
      cacheResult: hasHubGenreBatch,
    }),
  );

export type AnimeHubGenreFormat = "series" | "movie";

const genreFormatClause = (format: AnimeHubGenreFormat) =>
  format === "movie" ? ", format: MOVIE" : ", format_not: MOVIE";

const fetchGenreBatchRaw = async (
  startIndex: number,
  count: number,
  format: AnimeHubGenreFormat,
) => {
  const genres = ANIME_HUB_GENRES.slice(startIndex, startIndex + count);
  const genreVariables = genres
    .map((_, index) => `$genre${index}: [String]`)
    .join(",\n      ");
  const formatArgs = genreFormatClause(format);
  const genreFields = genres
    .map((genre, index) =>
      hubPageField(
        `genre${index}`,
        `sort: POPULARITY_DESC, genre_in: $genre${index}${formatArgs}`,
      ),
    )
    .join("\n");

  const query = `
    query AnimeHubGenreBatch(
      $perPage: Int!,
      ${genreVariables}
    ) {
      ${genreFields}
    }
  `;

  const variables = {
    perPage: ANIME_ROW_PAGE_SIZE,
    ...Object.fromEntries(
      genres.map((genre, index) => [`genre${index}`, [genre]]),
    ),
  };

  const payload = await fetchAniListHubBatch(query, variables);

  return genres.map((_, index) =>
    filterHubRow(payload.data?.[`genre${index}`]?.media ?? []),
  );
};

const safeFetchGenreBatchRaw = async (
  startIndex: number,
  count: number,
  format: AnimeHubGenreFormat,
): Promise<AniListMedia[][]> => {
  try {
    return await fetchGenreBatchRaw(startIndex, count, format);
  } catch (error) {
    console.error("AniList genre batch failed, retrying", {
      startIndex,
      format,
      error,
    });
    try {
      return await fetchGenreBatchRaw(startIndex, count, format);
    } catch {
      return Array.from({ length: count }, () => []);
    }
  }
};

const makeGenreBatchFetcher = (
  format: AnimeHubGenreFormat,
  startIndex: number,
) =>
  withStableHubGenreBatchCache(
    `anime-hub-genres-${format}-${startIndex}-${ANIME_HUB_CACHE_VERSION}`,
    () =>
      safeFetchGenreBatchRaw(startIndex, ANIME_HUB_GENRE_BATCH_SIZE, format),
  );

const seriesGenreBatches = [
  makeGenreBatchFetcher("series", 0),
  makeGenreBatchFetcher("series", 4),
  makeGenreBatchFetcher("series", 8),
] as const;

const movieGenreBatches = [
  makeGenreBatchFetcher("movie", 0),
  makeGenreBatchFetcher("movie", 4),
  makeGenreBatchFetcher("movie", 8),
] as const;

export const fetchAnimeHubAllGenreRows = async (
  format: AnimeHubGenreFormat,
): Promise<AniListMedia[][]> => {
  const batches = format === "movie" ? movieGenreBatches : seriesGenreBatches;
  const rows: AniListMedia[][] = [];

  // Sequential on purpose: AniList rate-limits by request count, so avoid
  // bursting all genre batches at once. The Next fetch cache (revalidate 1h)
  // dedupes repeat calls; this path only runs on a cold cache.
  for (const fetchBatch of batches) {
    const batch = await fetchBatch();
    rows.push(...batch);
  }

  return rows;
};

/**
 * Fetch a single genre row. Reuses the same batched AniList request (the whole
 * 4-genre batch is cached) so a one-genre showcase request costs one upstream
 * call instead of every genre — and repeat selections within the same batch
 * are free hits on the 1h Next fetch cache.
 */
export const fetchAnimeHubGenreRow = async (
  format: AnimeHubGenreFormat,
  genre: string,
): Promise<AniListMedia[]> => {
  const index = (ANIME_HUB_GENRES as readonly string[]).indexOf(genre);
  if (index < 0) return [];

  const batchIndex = Math.floor(index / ANIME_HUB_GENRE_BATCH_SIZE);
  const withinBatch = index % ANIME_HUB_GENRE_BATCH_SIZE;
  const batches = format === "movie" ? movieGenreBatches : seriesGenreBatches;
  const batch = await batches[batchIndex]?.();
  const row = batch?.[withinBatch];
  if (row?.length) return row;

  // A partial batch can omit one genre while its neighbors succeed. Recover
  // that genre independently, including when an older partial batch is cached.
  return safeFetchHubRowRaw(
    `sort: POPULARITY_DESC, genre_in: $genre${genreFormatClause(format)}`,
    { variables: { genre: [genre] } },
  );
};

export const fetchAnimeHubTrendingRaw = withStableHubRowCache(
  `anime-hub-row-trending-${ANIME_HUB_CACHE_VERSION}`,
  () => safeFetchHubRowRaw("sort: TRENDING_DESC"),
);

export const fetchAnimeHubPopularRaw = withStableHubRowCache(
  `anime-hub-row-popular-${ANIME_HUB_CACHE_VERSION}`,
  () => safeFetchHubRowRaw("sort: POPULARITY_DESC"),
);

export const fetchAnimeHubPastYearPopularRaw = withDailyHubRowCache(
  `anime-hub-past-year-popular-${ANIME_HUB_CACHE_VERSION}`,
  async () => {
    const { gte, lte } = await getCachedRollingYearDateRangeUtc();
    return safeFetchHubRowRaw(
      "sort: POPULARITY_DESC, startDate_greater: $startDateGreater, startDate_lesser: $startDateLesser",
      {
        variables: {
          startDateGreater: isoDateToAniListFuzzyDateInt(gte),
          startDateLesser: isoDateToAniListFuzzyDateInt(lte),
        },
      },
    );
  },
);

export const fetchAnimeHubSeasonPopularRaw = withSeasonHubRowCache(
  `anime-hub-row-season-${ANIME_HUB_CACHE_VERSION}`,
  (season) =>
    safeFetchHubRowRaw(
      "sort: POPULARITY_DESC, season: $season, seasonYear: $seasonYear",
      { variables: seasonQueryVariables(season) },
    ),
);

export const fetchAnimeHubAiringRaw = withStableHubRowCache(
  `anime-hub-row-airing-${ANIME_HUB_CACHE_VERSION}`,
  () => safeFetchHubRowRaw("sort: POPULARITY_DESC, status: RELEASING"),
);

export const fetchAnimeHubTopRatedRaw = withStableHubRowCache(
  `anime-hub-row-top-rated-${ANIME_HUB_CACHE_VERSION}`,
  () => safeFetchHubRowRaw("sort: SCORE_DESC"),
);

export const fetchAnimeHubMoviesRaw = withStableHubRowCache(
  `anime-hub-row-movies-${ANIME_HUB_CACHE_VERSION}`,
  () => safeFetchHubRowRaw("sort: POPULARITY_DESC, format: MOVIE"),
);

export const enrichAnimeHubTrendingRow = async (items: AniListMedia[]) =>
  enrichAniListHubRow(items, {
    fullEnrichCount: 1,
    lightweightCount: items.length,
    heroEnrichment: "full",
  });

export const enrichAnimeHubStandardRow = async (items: AniListMedia[]) =>
  enrichAniListMediaItemsLightweight(items, items.length, { skipIdsMoe: true });

/** Showcase rows opt into the fast path: bundled mappings, no per-item TMDB. */
export const enrichAnimeHubStandardRowFast = async (items: AniListMedia[]) =>
  enrichAniListMediaItemsFast(items);

const hubBrowseLink = (extra: Partial<AniListSearchParams> = {}) =>
  buildAniListUrl({
    medium: "ANIME",
    sort: "POPULARITY_DESC",
    ...extra,
  });

/** Stable browse links — no request-time season dependency. */
export const getAnimeHubLinks = cache(
  (): AnimeHubLinks => ({
    trending: hubBrowseLink({ sort: "TRENDING_DESC" }),
    popular: hubBrowseLink({ sort: "POPULARITY_DESC" }),
    airing: hubBrowseLink({ sort: "POPULARITY_DESC", status: "RELEASING" }),
    topRated: hubBrowseLink({ sort: "SCORE_DESC" }),
    movies: hubBrowseLink({ sort: "POPULARITY_DESC", format: "MOVIE" }),
    genre: (genre, format?: string) =>
      hubBrowseLink({
        genres: [genre],
        ...(format ? { format } : {}),
      }),
  }),
);

export const buildAnimeHubSeasonPopularLink = (season: AnimeSeasonContext) =>
  hubBrowseLink({
    sort: "POPULARITY_DESC",
    season: season.featuredSeason,
    year: season.featuredYear,
  });
