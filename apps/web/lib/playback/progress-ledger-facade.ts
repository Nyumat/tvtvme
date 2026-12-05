import type {
  ListedPlaybackProgress,
  PlaybackProgressEntry,
  PlaybackProgressKey,
  PlaybackProgressMap,
  TvEpisodeCoords,
} from "@/lib/playback/progress-storage";
import {
  mergePlaybackProgressEntry,
  parseProgressStorageKey,
  progressStorageKey,
} from "@/lib/playback/progress-storage";
import { notifyPlaybackProgressChanged } from "@/lib/playback/progress-change-events";
import {
  readStorageItem,
  removeStorageItem,
  writeStorageItem,
} from "@/lib/storage/legacy-key";

type LedgerEntry = PlaybackProgressEntry &
  Pick<PlaybackProgressKey, "contentCatalog" | "anilistId" | "tmdbId">;

type GuestLedgerState = {
  progress: Record<string, LedgerEntry>;
  lastTvEpisodes: Record<string, TvEpisodeCoords>;
};

export const GUEST_PLAYBACK_LEDGER_STORAGE_KEY = "tvtvme.playback.guest";

const guestLedger: GuestLedgerState = {
  progress: {},
  lastTvEpisodes: {},
};
let lastGuestSnapshot: string | null | undefined;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isNonNegativeNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

const isPositiveInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

const restoreGuestLedger = (): void => {
  if (typeof window === "undefined") return;

  try {
    const raw = readStorageItem(
      window.localStorage,
      GUEST_PLAYBACK_LEDGER_STORAGE_KEY,
    );
    if (raw === lastGuestSnapshot) return;

    const parsed: unknown = raw ? JSON.parse(raw) : null;
    const progress: Record<string, LedgerEntry> = {};
    const lastTvEpisodes: Record<string, TvEpisodeCoords> = {};
    if (isRecord(parsed)) {
      if (isRecord(parsed.progress)) {
        for (const [storageKey, entry] of Object.entries(parsed.progress)) {
          const key = parseProgressStorageKey(storageKey);
          if (
            !key ||
            progressStorageKey(key) !== storageKey ||
            !isPositiveInteger(key.contentId) ||
            (key.mediaType === "tv" &&
              (!isPositiveInteger(key.seasonNumber) ||
                !isPositiveInteger(key.episodeNumber))) ||
            !isRecord(entry) ||
            !isNonNegativeNumber(entry.watched) ||
            !isNonNegativeNumber(entry.duration) ||
            entry.watched > entry.duration ||
            !isNonNegativeNumber(entry.updatedAt)
          )
            continue;

          progress[storageKey] = {
            watched: entry.watched,
            duration: entry.duration,
            updatedAt: entry.updatedAt,
            ...(entry.contentCatalog === "anime" ||
            entry.contentCatalog === "tmdb"
              ? { contentCatalog: entry.contentCatalog }
              : {}),
            ...(isPositiveInteger(entry.anilistId)
              ? { anilistId: entry.anilistId }
              : {}),
            ...(isPositiveInteger(entry.tmdbId)
              ? { tmdbId: entry.tmdbId }
              : {}),
          };
        }
      }
      if (isRecord(parsed.lastTvEpisodes)) {
        for (const [contentId, coords] of Object.entries(
          parsed.lastTvEpisodes,
        )) {
          if (
            !isPositiveInteger(Number(contentId)) ||
            !isRecord(coords) ||
            !isPositiveInteger(coords.seasonNumber) ||
            !isPositiveInteger(coords.episodeNumber) ||
            !isNonNegativeNumber(coords.updatedAt)
          )
            continue;

          lastTvEpisodes[contentId] = {
            seasonNumber: coords.seasonNumber,
            episodeNumber: coords.episodeNumber,
            updatedAt: coords.updatedAt,
          };
        }
      }
    }
    guestLedger.progress = progress;
    guestLedger.lastTvEpisodes = lastTvEpisodes;
    lastGuestSnapshot = raw;
  } catch {
    // Keep this session's progress when browser storage is unavailable.
  }
};

const persistGuestLedger = (): void => {
  if (typeof window === "undefined") return;
  try {
    const raw = JSON.stringify(guestLedger);
    writeStorageItem(
      window.localStorage,
      GUEST_PLAYBACK_LEDGER_STORAGE_KEY,
      raw,
    );
    lastGuestSnapshot = raw;
  } catch {
    // Playback still works when storage is blocked or full.
  }
};

let signedInLedger: Record<string, LedgerEntry> | null = null;
let signedInLedgerLoaded = false;
let signedInUserId: string | null = null;
let signedInGeneration = 0;

/** Select an account immediately, so its pending fetch never exposes guest/other account data. */
export const beginSignedInLedgerHydration = (userId: string): number => {
  signedInGeneration += 1;
  if (signedInUserId !== userId || !signedInLedger) {
    signedInUserId = userId;
    signedInLedger = {};
    signedInLedgerLoaded = true;
    notifyPlaybackProgressChanged();
  }
  return signedInGeneration;
};

export const isCurrentSignedInLedgerHydration = (generation: number): boolean =>
  generation === signedInGeneration;

export const getSignedInLedgerUserId = (): string | null => signedInUserId;

export const resetGuestLedger = (): void => {
  guestLedger.progress = {};
  guestLedger.lastTvEpisodes = {};
  lastGuestSnapshot = undefined;
  if (typeof window === "undefined") return;
  try {
    removeStorageItem(window.localStorage, GUEST_PLAYBACK_LEDGER_STORAGE_KEY);
  } catch {
    // Storage may be disabled by the browser.
  }
};

export const setSignedInLedger = (
  entries: ListedPlaybackProgress[],
  generation?: number,
): void => {
  if (generation != null && !isCurrentSignedInLedgerHydration(generation))
    return;
  const map: Record<string, LedgerEntry> = {};
  for (const entry of entries) {
    if (
      !entry ||
      !isPositiveInteger(entry.contentId) ||
      entry.storageKey !== progressStorageKey(entry) ||
      (entry.mediaType !== "movie" && entry.mediaType !== "tv") ||
      (entry.mediaType === "tv" &&
        (!isPositiveInteger(entry.seasonNumber) ||
          !isPositiveInteger(entry.episodeNumber))) ||
      !isNonNegativeNumber(entry.watched) ||
      !isNonNegativeNumber(entry.duration) ||
      entry.watched > entry.duration ||
      !isNonNegativeNumber(entry.updatedAt)
    )
      continue;
    map[entry.storageKey] = {
      watched: entry.watched,
      duration: entry.duration,
      updatedAt: entry.updatedAt,
      contentCatalog: entry.contentCatalog,
      anilistId: entry.anilistId,
      tmdbId: entry.tmdbId,
    };
  }
  // A fetch begun before a local playback tick must not overwrite that tick.
  if (generation != null) {
    for (const [key, local] of Object.entries(signedInLedger ?? {})) {
      if (!map[key] || local.updatedAt >= map[key].updatedAt) map[key] = local;
    }
  }
  signedInLedger = map;
  signedInLedgerLoaded = true;
  notifyPlaybackProgressChanged();
};

export const clearSignedInLedger = (): void => {
  signedInGeneration += 1;
  signedInUserId = null;
  signedInLedger = null;
  signedInLedgerLoaded = false;
  notifyPlaybackProgressChanged();
};

export const isSignedInLedgerLoaded = (): boolean => signedInLedgerLoaded;

const isSignedInLedgerActive = (): boolean =>
  signedInLedgerLoaded && signedInLedger != null;

const activeMap = (): Record<string, LedgerEntry> => {
  if (signedInLedgerLoaded && signedInLedger) {
    return signedInLedger;
  }
  restoreGuestLedger();
  return guestLedger.progress;
};

export const readLedgerMap = (): PlaybackProgressMap => ({ ...activeMap() });

export const removeTitleFromPlaybackLedger = (
  {
    mediaType,
    contentId,
  }: Pick<PlaybackProgressKey, "mediaType" | "contentId">,
  userId: string | null,
): void => {
  if (signedInUserId !== userId) return;

  const map = activeMap();
  for (const storageKey of Object.keys(map)) {
    const key = parseProgressStorageKey(storageKey);
    if (key?.mediaType === mediaType && key.contentId === contentId) {
      delete map[storageKey];
    }
  }

  if (userId) {
    // A snapshot fetched before deletion must not restore removed entries.
    signedInGeneration += 1;
  } else {
    if (mediaType === "tv") delete guestLedger.lastTvEpisodes[contentId];
    persistGuestLedger();
  }
  notifyPlaybackProgressChanged();
};

export const readLedgerEntry = (
  key: PlaybackProgressKey,
): PlaybackProgressEntry | null => {
  const entry = activeMap()[progressStorageKey(key)];
  if (!entry || typeof entry.watched !== "number") {
    return null;
  }
  return entry;
};

export const writeLedgerEntry = (
  key: PlaybackProgressKey,
  entry: Omit<PlaybackProgressEntry, "updatedAt">,
): PlaybackProgressEntry => {
  const storageKey = progressStorageKey(key);
  const updatedAt = Date.now();
  const map = activeMap();
  const merged = mergePlaybackProgressEntry(map[storageKey], entry, updatedAt);
  map[storageKey] = {
    ...merged,
    contentCatalog: key.contentCatalog ?? map[storageKey]?.contentCatalog,
    anilistId: key.anilistId ?? map[storageKey]?.anilistId,
    tmdbId: key.tmdbId ?? map[storageKey]?.tmdbId,
  };

  if (
    !isSignedInLedgerActive() &&
    key.mediaType === "tv" &&
    key.seasonNumber != null &&
    key.episodeNumber != null
  ) {
    const tvKey = String(key.contentId);
    const next: TvEpisodeCoords = {
      seasonNumber: key.seasonNumber,
      episodeNumber: key.episodeNumber,
      updatedAt,
    };
    const current = guestLedger.lastTvEpisodes[tvKey];
    guestLedger.lastTvEpisodes[tvKey] =
      !current || next.updatedAt >= current.updatedAt ? next : current;
  }

  if (!isSignedInLedgerActive()) persistGuestLedger();
  return merged;
};

export const writeGuestLastTvEpisode = (
  contentId: number,
  coords: TvEpisodeCoords,
): void => {
  if (isSignedInLedgerActive()) return;
  restoreGuestLedger();
  const tvKey = String(contentId);
  const current = guestLedger.lastTvEpisodes[tvKey];
  if (!current || coords.updatedAt >= current.updatedAt) {
    guestLedger.lastTvEpisodes[tvKey] = coords;
    persistGuestLedger();
  }
};

export const readGuestLastTvEpisode = (
  contentId: number,
): TvEpisodeCoords | null => {
  if (isSignedInLedgerActive()) return null;
  restoreGuestLedger();
  const entry = guestLedger.lastTvEpisodes[String(contentId)];
  if (
    !entry ||
    !Number.isInteger(entry.seasonNumber) ||
    entry.seasonNumber <= 0 ||
    !Number.isInteger(entry.episodeNumber) ||
    entry.episodeNumber <= 0
  ) {
    return null;
  }
  return entry;
};

export const listLedgerEntries = (): ListedPlaybackProgress[] => {
  const map = activeMap();
  const listed: ListedPlaybackProgress[] = [];

  for (const [storageKey, entry] of Object.entries(map)) {
    if (
      !entry ||
      typeof entry.watched !== "number" ||
      typeof entry.duration !== "number" ||
      typeof entry.updatedAt !== "number"
    ) {
      continue;
    }

    const parsedKey = parseProgressStorageKey(storageKey);
    if (!parsedKey) {
      continue;
    }

    listed.push({
      ...parsedKey,
      ...(entry.contentCatalog != null
        ? { contentCatalog: entry.contentCatalog }
        : {}),
      ...(entry.anilistId != null ? { anilistId: entry.anilistId } : {}),
      ...(entry.tmdbId != null ? { tmdbId: entry.tmdbId } : {}),
      watched: entry.watched,
      duration: entry.duration,
      updatedAt: entry.updatedAt,
      storageKey,
    });
  }

  return listed.sort((a, b) => b.updatedAt - a.updatedAt);
};
