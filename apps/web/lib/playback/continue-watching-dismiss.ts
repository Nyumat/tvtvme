import {
  readStorageItem,
  removeStorageItem,
  writeStorageItem,
} from "@/lib/storage/legacy-key";

export const CONTINUE_WATCHING_DISMISSALS_STORAGE_KEY =
  "tvtvme.continueWatching.dismissed";

export type ContinueWatchingMediaType = "movie" | "tv";

export type ContinueWatchingDismissal = {
  dismissedAt: number;
};

export type ContinueWatchingDismissalMap = Record<
  string,
  ContinueWatchingDismissal
>;

export type ContinueWatchingTitleRef = {
  mediaType: ContinueWatchingMediaType;
  contentId: number;
  updatedAt: number;
};

const guestDismissals: ContinueWatchingDismissalMap = {};
let hydrated = false;

const dismissalStorage = (): Storage | null => {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage;
  } catch {
    return null;
  }
};

const isDismissalRecord = (
  value: unknown,
): value is ContinueWatchingDismissal =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as ContinueWatchingDismissal).dismissedAt === "number";

const readPersistedDismissals = (): ContinueWatchingDismissalMap => {
  const storage = dismissalStorage();
  if (!storage) return {};

  try {
    const raw = readStorageItem(
      storage,
      CONTINUE_WATCHING_DISMISSALS_STORAGE_KEY,
    );
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return {};

    const map: ContinueWatchingDismissalMap = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!isDismissalRecord(value)) continue;
      map[key] = { dismissedAt: value.dismissedAt };
    }
    return map;
  } catch {
    return {};
  }
};

const ensureDismissalsHydrated = (): void => {
  if (hydrated) return;
  hydrated = true;
  Object.assign(guestDismissals, readPersistedDismissals());
};

const persistDismissals = (): void => {
  const storage = dismissalStorage();
  if (!storage) return;

  try {
    writeStorageItem(
      storage,
      CONTINUE_WATCHING_DISMISSALS_STORAGE_KEY,
      JSON.stringify(guestDismissals),
    );
  } catch {
    void 0;
  }
};

export const resetContinueWatchingDismissals = (): void => {
  for (const key of Object.keys(guestDismissals)) {
    delete guestDismissals[key];
  }
  hydrated = false;
  const storage = dismissalStorage();
  if (!storage) return;
  try {
    removeStorageItem(storage, CONTINUE_WATCHING_DISMISSALS_STORAGE_KEY);
  } catch {
    void 0;
  }
};

export const continueWatchingTitleKey = (
  mediaType: ContinueWatchingMediaType,
  contentId: number,
): string => `${mediaType}:${contentId}`;

export const readContinueWatchingDismissals =
  (): ContinueWatchingDismissalMap => {
    ensureDismissalsHydrated();
    return { ...guestDismissals };
  };

export const isContinueWatchingDismissalActive = (
  mediaType: ContinueWatchingMediaType,
  contentId: number,
): boolean =>
  readContinueWatchingDismissals()[
    continueWatchingTitleKey(mediaType, contentId)
  ] != null;

/** A different episode is a new watch. Same-episode heartbeats keep the hide. */
export const progressShouldClearContinueWatchingDismissal = (input: {
  dismissedAt: Date | null;
  mediaType: ContinueWatchingMediaType;
  seasonNumber?: number;
  episodeNumber?: number;
  lastWatchedSeason: number | null;
  lastWatchedEpisode: number | null;
}): boolean => {
  if (!input.dismissedAt || input.mediaType !== "tv") return false;
  if (
    input.lastWatchedSeason == null ||
    input.lastWatchedEpisode == null ||
    input.seasonNumber == null ||
    input.episodeNumber == null
  ) {
    return false;
  }

  return (
    input.seasonNumber !== input.lastWatchedSeason ||
    input.episodeNumber !== input.lastWatchedEpisode
  );
};

export const dismissContinueWatchingTitle = (
  mediaType: ContinueWatchingMediaType,
  contentId: number,
  dismissedAt: number = Date.now(),
): Promise<boolean> => {
  ensureDismissalsHydrated();
  guestDismissals[continueWatchingTitleKey(mediaType, contentId)] = {
    dismissedAt,
  };
  persistDismissals();

  return fetch("/api/watchlist/dismiss", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mediaType, contentId, dismissedAt }),
  })
    .then((response) => response.ok)
    .catch(() => false);
};

export const isContinueWatchingTitleDismissed = (
  input: ContinueWatchingTitleRef,
  dismissals: ContinueWatchingDismissalMap = readContinueWatchingDismissals(),
): boolean => {
  const entry =
    dismissals[continueWatchingTitleKey(input.mediaType, input.contentId)];
  if (!entry || typeof entry.dismissedAt !== "number") {
    return false;
  }

  return entry.dismissedAt >= input.updatedAt;
};

export const filterDismissedContinueWatching = <
  T extends ContinueWatchingTitleRef,
>(
  items: T[],
  dismissals: ContinueWatchingDismissalMap = readContinueWatchingDismissals(),
): T[] =>
  items.filter((item) => !isContinueWatchingTitleDismissed(item, dismissals));

export const dismissalsFromWatchlist = (
  items: Array<{
    mediaType: ContinueWatchingMediaType;
    contentId: number;
    dismissedAt: Date | null;
  }>,
): ContinueWatchingDismissalMap => {
  const map: ContinueWatchingDismissalMap = {};
  for (const item of items) {
    if (!item.dismissedAt) {
      continue;
    }
    map[continueWatchingTitleKey(item.mediaType, item.contentId)] = {
      dismissedAt: new Date(item.dismissedAt).getTime(),
    };
  }
  return map;
};
