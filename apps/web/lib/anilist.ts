import "server-only";

import {
  ANILIST_ENDPOINT,
  type AniListPage,
  type AniListSearchParams,
} from "@/lib/anilist-shared";
import {
  isHiddenAniListListing,
  isHentaiGenreName,
} from "@/lib/catalog/hidden-catalog-listing";
import { resolveAnimeCatalogFallbackEffect } from "@/lib/server/anime-catalog-flow";
import {
  fetchResponseEffect,
  readJsonEffect,
  runCatalogEffect,
  type CatalogProviderError,
} from "@/lib/server/catalog-effect";
import { applyDataRevalidateCacheLife } from "@/lib/server/route-cache-life";
import { Effect } from "effect";

// Pure helpers, constants, and types stay client-safe in `./anilist-shared`.
// This module adds server-only fetching on top and re-exports the shared API
// so existing server imports keep working.
export {
  ANILIST_ENDPOINT,
  ANILIST_FORMAT_OPTIONS,
  ANILIST_GENRES,
  ANILIST_SEASON_OPTIONS,
  ANILIST_SORT_OPTIONS,
  ANILIST_STATUS_OPTIONS,
  ANIME_BROWSE_PATH,
  buildAniListUrl,
  cleanAniListDescription,
  getAniListPoster,
  getAniListTitle,
  getAniListYear,
  hasActiveAniListFilters,
  isAniListResultsLayout,
  mapAniListMediaToMediaItem,
  mapAniListPageToMediaItems,
  parseAniListSearchParams,
  requiresAdultAniListContent,
  type AniListMedia,
  type AniListMedium,
  type AniListPage,
  type AniListPageInfo,
  type AniListSearchParams,
  type AniListSort,
} from "@/lib/anilist-shared";

const ANILIST_FETCH_TIMEOUT_MS = 8000;

const ANILIST_PAGE_QUERY = `
  query AniListCatalog(
    $page: Int,
    $perPage: Int,
    $type: MediaType,
    $sort: [MediaSort],
    $countryOfOrigin: CountryCode,
    $genres: [String],
    $formats: [MediaFormat],
    $status: MediaStatus,
    $season: MediaSeason,
    $seasonYear: Int,
    $search: String,
    $isAdult: Boolean
  ) {
    Page(page: $page, perPage: $perPage) {
      pageInfo {
        currentPage
        lastPage
        hasNextPage
        total
        perPage
      }
      media(
        type: $type,
        sort: $sort,
        countryOfOrigin: $countryOfOrigin,
        genre_in: $genres,
        format_in: $formats,
        status: $status,
        season: $season,
        seasonYear: $seasonYear,
        search: $search,
        isAdult: $isAdult
      ) {
        id
        idMal
        title {
          romaji
          english
          native
        }
        type
        format
        status
        description(asHtml: false)
        season
        seasonYear
        episodes
        chapters
        volumes
        countryOfOrigin
        coverImage {
          large
          extraLarge
          color
        }
        bannerImage
        genres
        averageScore
        popularity
        trending
        startDate {
          year
          month
          day
        }
        siteUrl
        trailer {
          id
          site
        }
      }
    }
  }
`;

type AniListResponse = {
  data?: {
    Page?: AniListPage;
  };
  errors?: Array<{ message: string }>;
};

const compact = <T extends Record<string, unknown>>(input: T) =>
  Object.fromEntries(
    Object.entries(input).filter(
      ([, value]) =>
        value !== undefined &&
        value !== "" &&
        (!Array.isArray(value) || value.length > 0),
    ),
  );

const ANILIST_REVALIDATE_SECONDS = 3600;

const emptyAniListPage = (page: number, perPage: number): AniListPage => ({
  pageInfo: {
    currentPage: page,
    lastPage: page,
    hasNextPage: false,
    total: 0,
    perPage,
  },
  media: [],
});

const omitHiddenAniListPage = (page: AniListPage): AniListPage => ({
  ...page,
  media: page.media.filter((item) => !isHiddenAniListListing(item)),
});

const fetchAniListPageEffect = (options: {
  page?: number;
  perPage?: number;
  params: AniListSearchParams;
}): Effect.Effect<AniListPage, CatalogProviderError> =>
  Effect.map(fetchAniListPageEffectInner(options), omitHiddenAniListPage);

const fetchAniListPageEffectInner = ({
  page = 1,
  perPage = 24,
  params,
}: {
  page?: number;
  perPage?: number;
  params: AniListSearchParams;
}): Effect.Effect<AniListPage, CatalogProviderError> =>
  Effect.gen(function* () {
    const catalogGenres = params.genres.filter(
      (genre) => !isHentaiGenreName(genre),
    );
    if (params.genres.length > 0 && catalogGenres.length === 0) {
      return emptyAniListPage(page, perPage);
    }
    const catalogParams = { ...params, genres: catalogGenres };
    const variables = compact({
      page,
      perPage,
      type: "ANIME",
      sort: [catalogParams.sort],
      genres: catalogParams.genres,
      formats: catalogParams.format ? [catalogParams.format] : undefined,
      status: catalogParams.status,
      season: catalogParams.season,
      seasonYear: catalogParams.year,
      search: catalogParams.query,
      isAdult: false,
    });

    const responseResult = yield* Effect.either(
      fetchResponseEffect({
        provider: "anilist",
        input: ANILIST_ENDPOINT,
        timeoutMs: ANILIST_FETCH_TIMEOUT_MS,
        init: {
          method: "POST",
          headers: {
            accept: "application/json",
            "content-type": "application/json",
          },
          body: JSON.stringify({ query: ANILIST_PAGE_QUERY, variables }),
          next: { revalidate: ANILIST_REVALIDATE_SECONDS },
        },
      }),
    );
    if (responseResult._tag === "Left") {
      return yield* resolveAnimeCatalogFallbackEffect({
        page,
        perPage,
        params: catalogParams,
        reason: responseResult.left.message,
      });
    }
    const response = responseResult.right;

    if (!response.ok) {
      return yield* resolveAnimeCatalogFallbackEffect({
        page,
        perPage,
        params: catalogParams,
        reason: `status ${response.status}`,
      });
    }

    const payloadResult = yield* Effect.either(
      readJsonEffect<AniListResponse>("anilist", response),
    );
    if (payloadResult._tag === "Left") {
      return yield* resolveAnimeCatalogFallbackEffect({
        page,
        perPage,
        params: catalogParams,
        reason: payloadResult.left.message,
      });
    }
    const payload = payloadResult.right;
    if (payload.errors?.length) {
      return yield* resolveAnimeCatalogFallbackEffect({
        page,
        perPage,
        params: catalogParams,
        reason: payload.errors.map((error) => error.message).join("; "),
      });
    }

    return (
      payload.data?.Page ?? {
        pageInfo: {
          currentPage: page,
          lastPage: page,
          hasNextPage: false,
          total: 0,
          perPage,
        },
        media: [],
      }
    );
  });

const fetchAniListPageUncached = (options: {
  page?: number;
  perPage?: number;
  params: AniListSearchParams;
}): Promise<AniListPage> => runCatalogEffect(fetchAniListPageEffect(options));

export async function fetchAniListPage(options: {
  page?: number;
  perPage?: number;
  params: AniListSearchParams;
}): Promise<AniListPage> {
  "use cache";
  applyDataRevalidateCacheLife(ANILIST_REVALIDATE_SECONDS);
  return fetchAniListPageUncached(options);
}
