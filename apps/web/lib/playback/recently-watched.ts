import { match } from "ts-pattern";

import type { WatchlistItem } from "@/lib/domain/watchlist";
import { isSignedInLedgerLoaded } from "@/lib/playback/progress-ledger-facade";
import { buildAnilistTvDetailHref } from "@/lib/anilist-route-id";
import {
  filterDismissedContinueWatching,
  readContinueWatchingDismissals,
  type ContinueWatchingDismissalMap,
} from "@/lib/playback/continue-watching-dismiss";
import {
  PLAYBACK_FINISH_BUFFER_SECONDS,
  listPlaybackProgress,
  playbackProgressRatio,
  type ListedPlaybackProgress,
  type PlaybackMediaType,
  type TvEpisodeCoords,
} from "@/lib/playback/progress-storage";
import {
  readVidsrcProgressEntries,
  VIDSRC_PROGRESS_STORAGE_KEY,
  type VidsrcProgressEntry,
} from "@/lib/playback/vidsrc-progress-storage";

export const RECENTLY_WATCHED_LIMIT = 12;
export const WATCH_HISTORY_LIMIT = 100;
export { VIDSRC_PROGRESS_STORAGE_KEY, readVidsrcProgressEntries };

export type RecentlyWatchedStub = {
  mediaType: PlaybackMediaType;
  contentId: number;
  contentCatalog?: "tmdb" | "anime" | null;
  anilistId?: number | null;
  tmdbId?: number | null;
  seasonNumber?: number;
  episodeNumber?: number;
  progressRatio: number | null;
  /** Seconds into the title. Missing when the source has no playback clock. */
  watchedSeconds?: number | null;
  updatedAt: number;
  title?: string;
  backdropPath?: string | null;
  posterPath?: string | null;
  voteAverage?: number;
  year?: string;
};

export type RecentlyWatchedItem = {
  mediaType: PlaybackMediaType;
  contentId: number;
  title: string;
  href: string;
  backdropPath: string | null;
  posterPath: string | null;
  progressRatio: number | null;
  watchedSeconds?: number | null;
  updatedAt: number;
  seasonNumber?: number;
  episodeNumber?: number;
  voteAverage?: number;
  year?: string;
  isAnime: boolean;
  imdbId?: string | null;
  lastAiredSeason?: number;
  lastAiredEpisode?: number;
  showStatus?: string | null;
  hasNextEpisode?: boolean;
};

export type RecentlyWatchedScope = "all" | "movie" | "tv" | "anime";

/** Hide a movie bar at or under this much watched time. */
export const CONTINUE_WATCHING_MOVIE_MIN_PROGRESS_SECONDS = 5 * 60;
/** Hide a TV or anime bar at or under this much watched time. */
export const CONTINUE_WATCHING_TV_MIN_PROGRESS_SECONDS = 60;

export const showsContinueWatchingProgress = (
  item: Pick<RecentlyWatchedItem, "mediaType" | "watchedSeconds">,
): boolean => {
  if (item.watchedSeconds == null || !Number.isFinite(item.watchedSeconds)) {
    return true;
  }

  const minimum =
    item.mediaType === "movie"
      ? CONTINUE_WATCHING_MOVIE_MIN_PROGRESS_SECONDS
      : CONTINUE_WATCHING_TV_MIN_PROGRESS_SECONDS;

  return item.watchedSeconds > minimum;
};

const titleKey = (mediaType: PlaybackMediaType, contentId: number) =>
  `${mediaType}:${contentId}`;

const finiteWatchedSeconds = (
  watched: number | null | undefined,
): number | null =>
  typeof watched === "number" && Number.isFinite(watched) && watched >= 0
    ? watched
    : null;

const isFinishedMovie = (entry: ListedPlaybackProgress): boolean => {
  if (entry.mediaType !== "movie" || entry.duration <= 0) {
    return false;
  }
  return entry.duration - entry.watched <= PLAYBACK_FINISH_BUFFER_SECONDS;
};

const parseOptionalInt = (value: string | undefined): number | undefined => {
  if (!value) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
};

export const getVidsrcLastTvEpisode = (
  contentId: number,
): TvEpisodeCoords | null => {
  const match = readVidsrcProgressEntries().find((entry) => {
    if (entry.type !== "tv") {
      return false;
    }
    const id = Number.parseInt(entry.id, 10);
    return id === contentId;
  });

  if (!match) {
    return null;
  }

  const seasonNumber = parseOptionalInt(match.last_season_watched);
  const episodeNumber = parseOptionalInt(match.last_episode_watched);
  if (!seasonNumber || !episodeNumber) {
    return null;
  }

  return {
    seasonNumber,
    episodeNumber,
    updatedAt: match.last_updated ?? 0,
  };
};

export const buildRecentlyWatchedHref = (
  mediaType: PlaybackMediaType,
  contentId: number,
): string => {
  if (mediaType === "movie") {
    return `/movies/${contentId}`;
  }

  return `/tvshows/${contentId}`;
};

const stubsFromPlayback = (
  playback: ListedPlaybackProgress[],
): RecentlyWatchedStub[] =>
  playback
    .filter((entry) => !isFinishedMovie(entry))
    .map((entry) => ({
      mediaType: entry.mediaType,
      contentId: entry.contentId,
      contentCatalog: entry.contentCatalog ?? null,
      anilistId: entry.anilistId ?? null,
      tmdbId: entry.tmdbId ?? null,
      seasonNumber: entry.seasonNumber,
      episodeNumber: entry.episodeNumber,
      progressRatio: playbackProgressRatio(entry),
      watchedSeconds: finiteWatchedSeconds(entry.watched),
      updatedAt: entry.updatedAt,
    }));

const stubsFromVidsrc = (
  entries: VidsrcProgressEntry[],
): RecentlyWatchedStub[] => {
  const stubs: RecentlyWatchedStub[] = [];

  for (const entry of entries) {
    const contentId = Number.parseInt(entry.id, 10);
    if (!Number.isFinite(contentId) || contentId <= 0) {
      continue;
    }

    const seasonNumber =
      entry.type === "tv"
        ? parseOptionalInt(entry.last_season_watched)
        : undefined;
    const episodeNumber =
      entry.type === "tv"
        ? parseOptionalInt(entry.last_episode_watched)
        : undefined;

    const progress = entry.progress;
    const progressRatio =
      progress &&
      Number.isFinite(progress.watched) &&
      Number.isFinite(progress.duration) &&
      progress.duration > 0
        ? playbackProgressRatio(progress)
        : null;

    if (
      entry.type === "movie" &&
      progress &&
      progress.duration > 0 &&
      progress.duration - progress.watched <= PLAYBACK_FINISH_BUFFER_SECONDS
    ) {
      continue;
    }

    stubs.push({
      mediaType: entry.type,
      contentId,
      seasonNumber,
      episodeNumber,
      progressRatio,
      watchedSeconds: finiteWatchedSeconds(progress?.watched),
      updatedAt: entry.last_updated ?? 0,
      title: entry.title,
      backdropPath: entry.backdrop_path ?? null,
      posterPath: entry.poster_path ?? null,
    });
  }

  return stubs;
};

const hasWatchHistory = (item: WatchlistItem): boolean =>
  item.lastWatchedAt != null ||
  item.lastWatchedSeason != null ||
  item.lastWatchedEpisode != null;

const stubsFromWatchlist = (items: WatchlistItem[]): RecentlyWatchedStub[] =>
  items
    .filter((item) => item.status === "watching" && hasWatchHistory(item))
    .map((item) => {
      const updatedAt = item.lastWatchedAt
        ? new Date(item.lastWatchedAt).getTime()
        : new Date(item.updatedAt).getTime();

      return {
        mediaType: item.mediaType,
        contentId: item.contentId,
        contentCatalog: item.contentCatalog ?? null,
        anilistId: item.anilistId ?? null,
        tmdbId: item.tmdbId ?? null,
        seasonNumber: item.lastWatchedSeason ?? undefined,
        episodeNumber: item.lastWatchedEpisode ?? undefined,
        progressRatio: null,
        updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
      };
    });

const stubsFromWatchlistHistory = (
  items: WatchlistItem[],
): RecentlyWatchedStub[] =>
  items.filter(hasWatchHistory).map((item) => {
    const updatedAt = item.lastWatchedAt
      ? new Date(item.lastWatchedAt).getTime()
      : new Date(item.updatedAt).getTime();

    return {
      mediaType: item.mediaType,
      contentId: item.contentId,
      contentCatalog: item.contentCatalog ?? null,
      anilistId: item.anilistId ?? null,
      tmdbId: item.tmdbId ?? null,
      seasonNumber: item.lastWatchedSeason ?? undefined,
      episodeNumber: item.lastWatchedEpisode ?? undefined,
      progressRatio: null,
      updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
    };
  });

const stubsFromPlaybackHistory = (
  playback: ListedPlaybackProgress[],
): RecentlyWatchedStub[] =>
  playback.map((entry) => ({
    mediaType: entry.mediaType,
    contentId: entry.contentId,
    contentCatalog: entry.contentCatalog,
    anilistId: entry.anilistId,
    tmdbId: entry.tmdbId,
    seasonNumber: entry.seasonNumber,
    episodeNumber: entry.episodeNumber,
    progressRatio: playbackProgressRatio(entry),
    watchedSeconds: finiteWatchedSeconds(entry.watched),
    updatedAt: entry.updatedAt,
  }));

const stubsFromVidsrcHistory = (
  entries: VidsrcProgressEntry[],
): RecentlyWatchedStub[] => {
  const stubs: RecentlyWatchedStub[] = [];

  for (const entry of entries) {
    const contentId = Number.parseInt(entry.id, 10);
    if (!Number.isFinite(contentId) || contentId <= 0) {
      continue;
    }

    const seasonNumber =
      entry.type === "tv"
        ? parseOptionalInt(entry.last_season_watched)
        : undefined;
    const episodeNumber =
      entry.type === "tv"
        ? parseOptionalInt(entry.last_episode_watched)
        : undefined;

    const progress = entry.progress;
    const progressRatio =
      progress &&
      Number.isFinite(progress.watched) &&
      Number.isFinite(progress.duration) &&
      progress.duration > 0
        ? playbackProgressRatio(progress)
        : null;

    stubs.push({
      mediaType: entry.type,
      contentId,
      seasonNumber,
      episodeNumber,
      progressRatio,
      watchedSeconds: finiteWatchedSeconds(progress?.watched),
      updatedAt: entry.last_updated ?? 0,
      title: entry.title,
      backdropPath: entry.backdrop_path ?? null,
      posterPath: entry.poster_path ?? null,
    });
  }

  return stubs;
};

const mergeStub = (
  current: RecentlyWatchedStub | undefined,
  next: RecentlyWatchedStub,
): RecentlyWatchedStub => {
  if (!current) {
    return next;
  }

  const preferNext = next.updatedAt >= current.updatedAt;

  return {
    mediaType: next.mediaType,
    contentId: next.contentId,
    contentCatalog: preferNext
      ? (next.contentCatalog ?? current.contentCatalog)
      : (current.contentCatalog ?? next.contentCatalog),
    anilistId: preferNext
      ? (next.anilistId ?? current.anilistId)
      : (current.anilistId ?? next.anilistId),
    tmdbId: preferNext
      ? (next.tmdbId ?? current.tmdbId)
      : (current.tmdbId ?? next.tmdbId),
    seasonNumber: preferNext
      ? (next.seasonNumber ?? current.seasonNumber)
      : (current.seasonNumber ?? next.seasonNumber),
    episodeNumber: preferNext
      ? (next.episodeNumber ?? current.episodeNumber)
      : (current.episodeNumber ?? next.episodeNumber),
    progressRatio: next.progressRatio ?? current.progressRatio ?? null,
    watchedSeconds:
      next.progressRatio != null
        ? (next.watchedSeconds ?? current.watchedSeconds ?? null)
        : (current.watchedSeconds ?? next.watchedSeconds ?? null),
    updatedAt: Math.max(current.updatedAt, next.updatedAt),
    title: preferNext
      ? (next.title ?? current.title)
      : (current.title ?? next.title),
    backdropPath: preferNext
      ? (next.backdropPath ?? current.backdropPath)
      : (current.backdropPath ?? next.backdropPath),
    posterPath: preferNext
      ? (next.posterPath ?? current.posterPath)
      : (current.posterPath ?? next.posterPath),
    voteAverage: preferNext
      ? (next.voteAverage ?? current.voteAverage)
      : (current.voteAverage ?? next.voteAverage),
    year: preferNext
      ? (next.year ?? current.year)
      : (current.year ?? next.year),
  };
};

export const collectRecentlyWatchedStubs = (input: {
  playback?: ListedPlaybackProgress[];
  vidsrc?: VidsrcProgressEntry[];
  watchlist?: WatchlistItem[];
  dismissals?: ContinueWatchingDismissalMap;
  limit?: number;
  mediaTypes?: readonly PlaybackMediaType[];
}): RecentlyWatchedStub[] => {
  const merged = new Map<string, RecentlyWatchedStub>();
  const mediaTypes = input.mediaTypes;

  const sources = [
    ...stubsFromPlayback(input.playback ?? []),
    ...stubsFromVidsrc(input.vidsrc ?? []),
    ...stubsFromWatchlist(input.watchlist ?? []),
  ].filter((stub) => !mediaTypes || mediaTypes.includes(stub.mediaType));

  for (const stub of sources) {
    const key = titleKey(stub.mediaType, stub.contentId);
    merged.set(key, mergeStub(merged.get(key), stub));
  }

  return filterDismissedContinueWatching(
    [...merged.values()].sort((a, b) => b.updatedAt - a.updatedAt),
    input.dismissals ?? {},
  ).slice(0, input.limit ?? RECENTLY_WATCHED_LIMIT);
};

export const collectLocalRecentlyWatchedStubs = (
  watchlist: WatchlistItem[] = [],
  options: {
    limit?: number;
    mediaTypes?: readonly PlaybackMediaType[];
    dismissals?: ContinueWatchingDismissalMap;
  } = {},
): RecentlyWatchedStub[] =>
  collectRecentlyWatchedStubs({
    playback: listPlaybackProgress(),
    vidsrc: isSignedInLedgerLoaded() ? [] : readVidsrcProgressEntries(),
    watchlist,
    dismissals: options.dismissals ?? readContinueWatchingDismissals(),
    limit: options.limit ?? RECENTLY_WATCHED_LIMIT,
    mediaTypes: options.mediaTypes,
  });

export const collectWatchHistoryStubs = (input: {
  playback?: ListedPlaybackProgress[];
  vidsrc?: VidsrcProgressEntry[];
  watchlist?: WatchlistItem[];
  limit?: number;
  mediaTypes?: readonly PlaybackMediaType[];
}): RecentlyWatchedStub[] => {
  const merged = new Map<string, RecentlyWatchedStub>();
  const mediaTypes = input.mediaTypes;

  const sources = [
    ...stubsFromPlaybackHistory(input.playback ?? []),
    ...stubsFromVidsrcHistory(input.vidsrc ?? []),
    ...stubsFromWatchlistHistory(input.watchlist ?? []),
  ].filter((stub) => !mediaTypes || mediaTypes.includes(stub.mediaType));

  for (const stub of sources) {
    const key = titleKey(stub.mediaType, stub.contentId);
    merged.set(key, mergeStub(merged.get(key), stub));
  }

  return [...merged.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, input.limit ?? WATCH_HISTORY_LIMIT);
};

export const collectLocalWatchHistoryStubs = (
  watchlist: WatchlistItem[] = [],
  options: {
    limit?: number;
    mediaTypes?: readonly PlaybackMediaType[];
  } = {},
): RecentlyWatchedStub[] =>
  collectWatchHistoryStubs({
    playback: listPlaybackProgress(),
    vidsrc: isSignedInLedgerLoaded() ? [] : readVidsrcProgressEntries(),
    watchlist,
    limit: options.limit ?? WATCH_HISTORY_LIMIT,
    mediaTypes: options.mediaTypes,
  });

export const matchesRecentlyWatchedScope = (
  item: Pick<RecentlyWatchedItem, "mediaType" | "isAnime">,
  scope: RecentlyWatchedScope,
): boolean =>
  match(scope)
    .with("all", () => true)
    .with("movie", () => item.mediaType === "movie")
    .with("tv", () => item.mediaType === "tv" && !item.isAnime)
    .with("anime", () => item.isAnime)
    .exhaustive();

const MOVIE_SCOPE_MEDIA_TYPES = [
  "movie",
] as const satisfies readonly PlaybackMediaType[];
const TV_SCOPE_MEDIA_TYPES = [
  "tv",
] as const satisfies readonly PlaybackMediaType[];

export const mediaTypesForScope = (
  scope: RecentlyWatchedScope,
): readonly PlaybackMediaType[] | undefined =>
  match(scope)
    .with("movie", () => MOVIE_SCOPE_MEDIA_TYPES)
    .with("tv", () => TV_SCOPE_MEDIA_TYPES)
    .with("anime", "all", () => undefined)
    .exhaustive();

const isValidAnilistId = (value: number | null | undefined): boolean =>
  typeof value === "number" && Number.isInteger(value) && value > 0;

export const toRecentlyWatchedItem = (
  stub: RecentlyWatchedStub,
  media: {
    title: string;
    backdropPath?: string | null;
    posterPath?: string | null;
    voteAverage?: number;
    year?: string;
    isAnime?: boolean;
    /** Verified AniList id — never fabricate one from `stub.contentId`. */
    anilistId?: number | null;
    imdbId?: string | null;
    lastAiredSeason?: number;
    lastAiredEpisode?: number;
    showStatus?: string | null;
    hasNextEpisode?: boolean;
  },
): RecentlyWatchedItem => {
  const isAnime = media.isAnime ?? false;
  const hasVerifiedAnilistId = isValidAnilistId(media.anilistId);
  let href =
    isAnime && hasVerifiedAnilistId
      ? buildAnilistTvDetailHref(media.anilistId as number)
      : buildRecentlyWatchedHref(stub.mediaType, stub.contentId);
  if (
    stub.mediaType === "tv" &&
    Number.isSafeInteger(stub.seasonNumber) &&
    (stub.seasonNumber ?? 0) > 0 &&
    Number.isSafeInteger(stub.episodeNumber) &&
    (stub.episodeNumber ?? 0) > 0
  ) {
    const params = new URLSearchParams({
      season: String(stub.seasonNumber),
      episode: String(stub.episodeNumber),
    });
    href = `${href}${href.includes("?") ? "&" : "?"}${params}`;
  }

  return {
    mediaType: stub.mediaType,
    contentId: stub.contentId,
    title: media.title || stub.title || "Untitled",
    href,
    backdropPath: media.backdropPath ?? stub.backdropPath ?? null,
    posterPath: media.posterPath ?? stub.posterPath ?? null,
    progressRatio: stub.progressRatio,
    watchedSeconds: stub.watchedSeconds ?? null,
    updatedAt: stub.updatedAt,
    seasonNumber: stub.seasonNumber,
    episodeNumber: stub.episodeNumber,
    voteAverage: media.voteAverage ?? stub.voteAverage,
    year: media.year ?? stub.year,
    isAnime,
    imdbId: media.imdbId ?? null,
    lastAiredSeason: media.lastAiredSeason,
    lastAiredEpisode: media.lastAiredEpisode,
    showStatus: media.showStatus,
    hasNextEpisode: media.hasNextEpisode,
  };
};
