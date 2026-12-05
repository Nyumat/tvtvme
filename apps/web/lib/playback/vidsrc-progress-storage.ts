import {
  setPlaybackProgress,
  type PlaybackProgressKey,
} from "@/lib/playback/progress-storage";

export const VIDSRC_PROGRESS_STORAGE_KEY = "vidsrcwtf-Progress";

export type VidsrcProgressEntry = {
  id: string;
  type: "movie" | "tv";
  title?: string;
  poster_path?: string;
  backdrop_path?: string;
  progress?: { watched: number; duration: number };
  last_updated?: number;
  number_of_episodes?: number;
  number_of_seasons?: number;
  last_season_watched?: string;
  last_episode_watched?: string;
};

export type VidsrcProgressMap = Record<string, VidsrcProgressEntry>;

const isValidEntry = (entry: unknown): entry is VidsrcProgressEntry =>
  Boolean(entry) &&
  typeof entry === "object" &&
  typeof (entry as VidsrcProgressEntry).id === "string" &&
  ((entry as VidsrcProgressEntry).type === "movie" ||
    (entry as VidsrcProgressEntry).type === "tv");

export const isSingleVidsrcProgressEntry = (
  data: VidsrcProgressEntry | VidsrcProgressMap,
): data is VidsrcProgressEntry => {
  const candidate = data as VidsrcProgressEntry;
  return typeof candidate.id === "string" && typeof candidate.type === "string";
};

const entryStorageKey = (entry: VidsrcProgressEntry): string => entry.id;

const readRawVidsrcProgressPayload = ():
  | VidsrcProgressEntry
  | VidsrcProgressMap
  | null => {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    const raw = window.localStorage.getItem(VIDSRC_PROGRESS_STORAGE_KEY);
    if (!raw) {
      return null;
    }

    const parsed = JSON.parse(raw) as
      | VidsrcProgressEntry
      | Record<string, VidsrcProgressEntry>;

    if (!parsed || typeof parsed !== "object") {
      return null;
    }

    if (isSingleVidsrcProgressEntry(parsed)) {
      return parsed;
    }

    return parsed;
  } catch {
    return null;
  }
};

export const readVidsrcProgressMap = (): VidsrcProgressMap => {
  const payload = readRawVidsrcProgressPayload();
  if (!payload) {
    return {};
  }

  if (isSingleVidsrcProgressEntry(payload)) {
    return { [entryStorageKey(payload)]: payload };
  }

  const map: VidsrcProgressMap = {};
  for (const entry of Object.values(payload)) {
    if (!isValidEntry(entry)) {
      continue;
    }
    map[entryStorageKey(entry)] = entry;
  }
  return map;
};

export const readVidsrcProgressEntries = (): VidsrcProgressEntry[] =>
  Object.values(readVidsrcProgressMap()).filter(isValidEntry);

export const removeVidsrcTitleProgress = ({
  mediaType,
  contentId,
}: Pick<PlaybackProgressKey, "mediaType" | "contentId">): void => {
  const map = readVidsrcProgressMap();
  const entries = Object.entries(map);
  const remaining = entries.filter(
    ([, entry]) =>
      entry.type !== mediaType || Number.parseInt(entry.id, 10) !== contentId,
  );
  if (remaining.length !== entries.length) {
    window.localStorage.setItem(
      VIDSRC_PROGRESS_STORAGE_KEY,
      JSON.stringify(Object.fromEntries(remaining)),
    );
  }
};

const MAX_PAYLOAD_ENTRIES = 100;
const MAX_DURATION_SECONDS = 24 * 60 * 60;
const MAX_EPISODE_COORDINATE = 10_000;

const positiveIntegerString = (value: unknown): number | null => {
  if (typeof value !== "string" || !/^[1-9]\d{0,15}$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
};

export type NormalizedVidsrcProgress = {
  key: PlaybackProgressKey;
  watched: number;
  duration: number;
};

/** Treat all message data as untrusted, even after validating its sender. */
export const normalizeVidsrcProgressPayload = (
  data: unknown,
): NormalizedVidsrcProgress[] => {
  if (!data || typeof data !== "object" || Array.isArray(data)) return [];
  const entries = isValidEntry(data) ? [data] : Object.values(data);
  if (entries.length > MAX_PAYLOAD_ENTRIES) return [];
  const normalized: NormalizedVidsrcProgress[] = [];
  for (const entry of entries) {
    if (!isValidEntry(entry)) continue;
    const contentId = positiveIntegerString(entry.id);
    const progress = entry.progress;
    if (
      !contentId ||
      !progress ||
      typeof progress !== "object" ||
      !Number.isFinite(progress.watched) ||
      !Number.isFinite(progress.duration) ||
      progress.watched < 0 ||
      progress.duration <= 0 ||
      progress.duration > MAX_DURATION_SECONDS ||
      progress.watched > progress.duration ||
      (entry.last_updated != null &&
        (!Number.isFinite(entry.last_updated) ||
          entry.last_updated < 0 ||
          entry.last_updated > Date.now() + 5 * 60_000))
    )
      continue;

    const key: PlaybackProgressKey = { mediaType: entry.type, contentId };
    if (entry.type === "tv") {
      const seasonNumber = positiveIntegerString(entry.last_season_watched);
      const episodeNumber = positiveIntegerString(entry.last_episode_watched);
      if (
        !seasonNumber ||
        !episodeNumber ||
        seasonNumber > MAX_EPISODE_COORDINATE ||
        episodeNumber > MAX_EPISODE_COORDINATE
      )
        continue;
      key.seasonNumber = seasonNumber;
      key.episodeNumber = episodeNumber;
    }
    normalized.push({
      key,
      watched: progress.watched,
      duration: progress.duration,
    });
  }
  return normalized;
};

/** Only call for an authenticated frame message; this function validates data, not its sender. */
export const persistVidsrcProgressPayload = (
  data: unknown,
): NormalizedVidsrcProgress[] => {
  const entries = normalizeVidsrcProgressPayload(data);
  for (const { key, watched, duration } of entries) {
    setPlaybackProgress(key, { watched, duration });
  }
  return entries;
};
