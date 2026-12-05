import "server-only";

import {
  isHiddenCatalogRecord,
  omitHiddenCatalogListings,
} from "@/lib/catalog/hidden-catalog-listing";
import type { EpisodeInfo } from "@/lib/domain/episodes";
import type { WatchlistItem } from "@/lib/domain/watchlist";
import { getCachedMovieDetail } from "@/lib/media-detail-cache";
import type {
  BecauseYouWatchedResult,
  BecauseYouWatchedSeed,
} from "@/lib/personalization/because-you-watched";
import {
  buildAnimeUpNextHref,
  buildUpNextHref,
  collectUpNextCandidates,
  selectWatchingShowsForEpisodeCheck,
  upNextEpisodeQuery,
  type UpNextCandidate,
} from "@/lib/personalization/up-next";
import {
  serializeEpisodeInfo,
  type PersonalizedHomeResponseWire,
  type PersonalizedUpNextItemWire,
  type PersonalizedHomeSection,
} from "@/lib/personalization/personalized-home-types";
import {
  collectRecentlyWatchedStubs,
  RECENTLY_WATCHED_LIMIT,
  toRecentlyWatchedItem,
  type RecentlyWatchedItem,
  type RecentlyWatchedStub,
} from "@/lib/playback/recently-watched";
import { dismissalsFromWatchlist } from "@/lib/playback/continue-watching-dismiss";
import { listUserPlaybackProgress } from "@/lib/server/playback-progress";
import type { ListedPlaybackProgress } from "@/lib/playback/progress-storage";
import { enrichRecentlyWatchedStub } from "@/lib/playback/enrich-recently-watched";
import {
  makeEpisodeCheckCacheKey,
  resolveEpisodeCheckForShow,
} from "@/lib/server/episode-check-cache";
import { getCoalescingMemoryCache } from "@/lib/cache/coalescing-memory-cache";
import { runInChunks } from "@/lib/server/chunked-parallel";
import {
  createServerRecentlyWatchedEnrichmentFetchers,
  createTvDetailFetcher,
  type TvDetailFetcher,
} from "@/lib/server/enrich-recently-watched-server";
import { contentRefFromWatchlistItem } from "@/lib/content/content-catalog";
import { resolveTmdbTvRecommendationsId } from "@/lib/server/resolve-watchlist-tv-tmdb-id";
import { isAnime } from "@/utils/anilist-helpers";
import type { MediaItem } from "@/lib/domain/typings";
import type { MovieWithMediaType, TvShowWithMediaType } from "@/tmdb/models";
import { takeUniqueByIdInOrder } from "@/lib/catalog-page-dedupe";
import { tmdb } from "@/tmdb/api";
import {
  BECAUSE_YOU_WATCHED_LIMIT,
  BECAUSE_YOU_WATCHED_SEED_FETCH_CHUNK_SIZE,
  BECAUSE_YOU_WATCHED_SEED_LIMIT,
} from "@/lib/personalization/because-you-watched";

export type { PersonalizedHomeResponseWire as PersonalizedHomeResponse } from "@/lib/personalization/personalized-home-types";

const readMovieTitle = (
  detail: MediaItem | null | undefined,
  fallback?: string,
): string | undefined => {
  if (detail && "title" in detail && typeof detail.title === "string") {
    return detail.title;
  }
  return fallback;
};

const enrichUpNextCandidate = async (
  candidate: UpNextCandidate,
  fetchTv: TvDetailFetcher,
): Promise<PersonalizedUpNextItemWire | null> => {
  const fetched = await fetchTv(candidate.contentId);
  if (!fetched) {
    return null;
  }

  const detail = fetched.detail;
  const title = detail.name;
  if (!title || isHiddenCatalogRecord(detail, title)) {
    return null;
  }

  const isAnimeItem = fetched.catalog === "anime" || isAnime(detail);
  const verifiedAnilistId =
    typeof detail.sourceAnilistId === "number" &&
    Number.isInteger(detail.sourceAnilistId) &&
    detail.sourceAnilistId > 0
      ? detail.sourceAnilistId
      : fetched.catalog === "anime"
        ? candidate.contentId
        : null;
  // Resolve the target episode once so the visible S# · E# label and the
  // playback href can never disagree (they have different fallback rules).
  const nextEpisode = upNextEpisodeQuery(
    candidate.episodeInfo.nextUnwatchedEpisode,
    candidate.watchlistItem.lastWatchedSeason,
    candidate.watchlistItem.lastWatchedEpisode,
  );
  const nextEpisodeCoords = {
    seasonNumber: nextEpisode.season,
    episodeNumber: nextEpisode.episode,
  };

  const stub = {
    mediaType: "tv" as const,
    contentId: candidate.contentId,
    seasonNumber: nextEpisodeCoords.seasonNumber,
    episodeNumber: nextEpisodeCoords.episodeNumber,
    progressRatio: null,
    updatedAt: candidate.watchlistItem.lastWatchedAt
      ? new Date(candidate.watchlistItem.lastWatchedAt).getTime()
      : new Date(candidate.watchlistItem.updatedAt).getTime(),
  };

  const item = toRecentlyWatchedItem(stub, {
    title,
    backdropPath: detail.backdrop_path,
    posterPath: detail.poster_path,
    voteAverage: detail.vote_average,
    year: detail.first_air_date?.substring(0, 4),
    isAnime: isAnimeItem,
    anilistId: verifiedAnilistId,
  });

  const upNextHref =
    isAnimeItem && verifiedAnilistId
      ? buildAnimeUpNextHref(verifiedAnilistId, nextEpisodeCoords)
      : buildUpNextHref(candidate.contentId, nextEpisodeCoords);

  return {
    ...item,
    href: upNextHref,
    episodeInfo: serializeEpisodeInfo(candidate.episodeInfo),
    upNextHref,
  };
};

const tryBecauseYouWatchedStub = async (
  stub: RecentlyWatchedStub,
  excludeIds: ReadonlySet<number>,
  fetchTv: TvDetailFetcher,
): Promise<BecauseYouWatchedSeed | null> => {
  if (stub.mediaType === "movie") {
    const [detail, page] = await Promise.all([
      stub.title
        ? Promise.resolve(null)
        : getCachedMovieDetail(String(stub.contentId), { append: "shell" }),
      tmdb.movie.recommendations({ id: String(stub.contentId), page: "1" }),
    ]);
    const seedTitle = readMovieTitle(detail, stub.title);
    if (!seedTitle || isHiddenCatalogRecord(detail, seedTitle)) {
      return null;
    }

    const items = takeUniqueByIdInOrder(
      omitHiddenCatalogListings(page.results ?? []).map(
        (movie) =>
          ({
            ...movie,
            media_type: "movie",
          }) satisfies MovieWithMediaType,
      ),
      new Set(excludeIds),
      BECAUSE_YOU_WATCHED_LIMIT,
    );

    if (items.length === 0) {
      return null;
    }

    return {
      contentId: stub.contentId,
      seedTitle,
      mediaType: "movie",
      items,
    };
  }

  const recommendationsTmdbId = await resolveTmdbTvRecommendationsId({
    mediaType: "tv",
    contentId: stub.contentId,
    contentCatalog: stub.contentCatalog ?? null,
    anilistId: stub.anilistId ?? null,
    tmdbId: stub.tmdbId ?? null,
  });
  if (recommendationsTmdbId == null) {
    return null;
  }

  const [page, fetched] = await Promise.all([
    tmdb.tv.recommendations({
      id: String(recommendationsTmdbId),
      page: "1",
    }),
    stub.title ? Promise.resolve(null) : fetchTv(stub.contentId),
  ]);
  const seedTitle = stub.title ?? fetched?.detail.name;
  if (!seedTitle || isHiddenCatalogRecord(fetched?.detail, seedTitle)) {
    return null;
  }

  const items = takeUniqueByIdInOrder(
    omitHiddenCatalogListings(page.results ?? []).map(
      (show) =>
        ({
          ...show,
          media_type: "tv",
        }) satisfies TvShowWithMediaType,
    ),
    new Set(excludeIds),
    BECAUSE_YOU_WATCHED_LIMIT,
  );

  if (items.length === 0) {
    return null;
  }

  return {
    contentId: stub.contentId,
    seedTitle,
    mediaType: "tv",
    items,
  };
};

const fetchBecauseYouWatchedRow = async (
  stubs: RecentlyWatchedStub[],
  excludeIds: ReadonlySet<number>,
  fetchTv: TvDetailFetcher,
): Promise<BecauseYouWatchedResult | null> => {
  const seedResults = await runInChunks(
    stubs.slice(0, BECAUSE_YOU_WATCHED_SEED_LIMIT),
    (stub) =>
      tryBecauseYouWatchedStub(stub, excludeIds, fetchTv).catch(() => null),
    BECAUSE_YOU_WATCHED_SEED_FETCH_CHUNK_SIZE,
  );

  const seeds = seedResults.filter(
    (seed): seed is BecauseYouWatchedSeed => seed !== null,
  );
  const primarySeed = seeds[0];
  if (!primarySeed) {
    return null;
  }

  return {
    ...primarySeed,
    seeds,
  };
};

/** Server-side section cache, keyed by account, watchlist and playback state. */
export const PERSONALIZED_HOME_CACHE_TTL_MS = 3 * 60_000;

const personalizedHomeCache = getCoalescingMemoryCache(
  "personalized-home-response",
  {
    ttlMs: PERSONALIZED_HOME_CACHE_TTL_MS,
    maxEntries: 100,
  },
);

const watchlistFingerprint = (watchlistItems: WatchlistItem[]): string =>
  watchlistItems
    .map(
      (item) =>
        `${item.id}:${item.status}:${item.lastWatchedSeason ?? ""}:${item.lastWatchedEpisode ?? ""}:${new Date(item.updatedAt).getTime()}`,
    )
    .join(",");

const buildUpNextItems = async (
  watchlistItems: WatchlistItem[],
  fetchTv: TvDetailFetcher,
): Promise<PersonalizedUpNextItemWire[]> => {
  const tvWatching = selectWatchingShowsForEpisodeCheck(watchlistItems);
  const episodeEntries = await runInChunks(tvWatching, async (item) => {
    const cacheKey = makeEpisodeCheckCacheKey(
      "personalized",
      item.contentId,
      item.lastWatchedSeason,
      item.lastWatchedEpisode,
      item.status,
    );
    const episodeInfo = await resolveEpisodeCheckForShow(
      contentRefFromWatchlistItem(item),
      item.lastWatchedSeason,
      item.lastWatchedEpisode,
      cacheKey,
    );
    return episodeInfo ? { contentId: item.contentId, episodeInfo } : null;
  });

  const episodeData: Record<number, EpisodeInfo> = {};
  for (const entry of episodeEntries) {
    if (entry) episodeData[entry.contentId] = entry.episodeInfo;
  }
  const results = await runInChunks(
    collectUpNextCandidates(watchlistItems, episodeData),
    (candidate) => enrichUpNextCandidate(candidate, fetchTv),
    4,
  );
  return results.filter(
    (item): item is PersonalizedUpNextItemWire => item !== null,
  );
};

export const buildPersonalizedHomeResponse = async (
  watchlistItems: WatchlistItem[],
  userId?: string,
  section?: PersonalizedHomeSection,
  prefetchedPlayback?: ListedPlaybackProgress[],
): Promise<PersonalizedHomeResponseWire> => {
  const fetchTv = createTvDetailFetcher();
  const enrichmentFetchers =
    createServerRecentlyWatchedEnrichmentFetchers(fetchTv);
  const playback =
    section === "upNext"
      ? []
      : (prefetchedPlayback ??
        (userId != null ? await listUserPlaybackProgress(userId) : []));
  const stubs = collectRecentlyWatchedStubs({
    playback,
    watchlist: watchlistItems,
    dismissals: dismissalsFromWatchlist(watchlistItems),
    limit: RECENTLY_WATCHED_LIMIT,
  });

  // Each section can be requested independently; Up Next enrichment starts
  // immediately after its own episode checks, independent of recommendations.
  const [recentlyWatchedResults, upNext, becauseYouWatched] = await Promise.all(
    [
      !section || section === "recentlyWatched"
        ? runInChunks(
            stubs,
            (stub) => enrichRecentlyWatchedStub(stub, enrichmentFetchers),
            4,
          )
        : Promise.resolve([]),
      !section || section === "upNext"
        ? buildUpNextItems(watchlistItems, fetchTv)
        : Promise.resolve([]),
      (!section || section === "becauseYouWatched") && stubs.length > 0
        ? fetchBecauseYouWatchedRow(
            stubs,
            new Set(stubs.map((stub) => stub.contentId)),
            fetchTv,
          )
        : Promise.resolve(null),
    ],
  );
  return {
    recentlyWatched: recentlyWatchedResults.filter(
      (item): item is RecentlyWatchedItem => item !== null,
    ),
    upNext,
    becauseYouWatched,
  };
};

export const buildCachedPersonalizedHomeResponse = async (
  userId: string,
  watchlistItems: WatchlistItem[],
  section?: PersonalizedHomeSection,
): Promise<PersonalizedHomeResponseWire> => {
  // Playback writes do not necessarily change the watchlist. Include the ledger
  // fingerprint so a refetch after progress changes cannot return a stale row.
  const playback =
    section === "upNext" ? [] : await listUserPlaybackProgress(userId);
  const playbackFingerprint = playback.map((entry) => [
    entry.storageKey,
    entry.updatedAt,
    entry.watched,
    entry.duration,
  ]);
  const key = JSON.stringify([
    userId,
    section ?? "all",
    watchlistFingerprint(watchlistItems),
    playbackFingerprint,
  ]);
  return personalizedHomeCache.load(key, () =>
    buildPersonalizedHomeResponse(watchlistItems, userId, section, playback),
  );
};
