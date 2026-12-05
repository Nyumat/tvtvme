"use client";

import {
  PLAYBACK_PROGRESS_STORAGE_KEY,
  LAST_TV_EPISODE_STORAGE_KEY,
  parseProgressStorageKey,
  type ListedPlaybackProgress,
} from "@/lib/playback/progress-storage";
import {
  beginSignedInLedgerHydration,
  isCurrentSignedInLedgerHydration,
  setSignedInLedger,
} from "@/lib/playback/progress-ledger-facade";
import {
  readStorageItem,
  removeStorageItem,
  writeStorageItem,
} from "@/lib/storage/legacy-key";

const migrationKeyForUser = (userId: string): string =>
  `tvtvme:playback-ledger-migrated:${userId}`;

const readLegacyLocalProgress = (): ListedPlaybackProgress[] => {
  if (typeof window === "undefined") {
    return [];
  }

  try {
    const raw = readStorageItem(
      window.localStorage,
      PLAYBACK_PROGRESS_STORAGE_KEY,
    );
    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw) as Record<
      string,
      { watched: number; duration: number; updatedAt: number }
    >;

    const listed: ListedPlaybackProgress[] = [];
    for (const [storageKey, entry] of Object.entries(parsed)) {
      if (
        !entry ||
        typeof entry.watched !== "number" ||
        typeof entry.duration !== "number"
      ) {
        continue;
      }

      const parsedKey = parseProgressStorageKey(storageKey);
      if (!parsedKey) {
        continue;
      }

      listed.push({
        ...parsedKey,
        watched: entry.watched,
        duration: entry.duration,
        updatedAt: entry.updatedAt ?? Date.now(),
        storageKey,
      });
    }

    return listed;
  } catch {
    return [];
  }
};

const clearLegacyLocalProgress = (): void => {
  if (typeof window === "undefined") {
    return;
  }

  try {
    removeStorageItem(window.localStorage, PLAYBACK_PROGRESS_STORAGE_KEY);
    removeStorageItem(window.localStorage, LAST_TV_EPISODE_STORAGE_KEY);
  } catch {
    // Storage restrictions must not prevent the server ledger from hydrating.
  }
};

const hasMigratedForUser = (userId: string): boolean => {
  try {
    return (
      typeof window !== "undefined" &&
      readStorageItem(window.localStorage, migrationKeyForUser(userId)) ===
        "true"
    );
  } catch {
    return false;
  }
};

const entriesFromPayload = (payload: unknown): ListedPlaybackProgress[] => {
  if (
    !payload ||
    typeof payload !== "object" ||
    !("entries" in payload) ||
    !Array.isArray(payload.entries)
  )
    return [];
  // Each entry is validated at the ledger boundary before it can be read.
  return payload.entries as ListedPlaybackProgress[];
};

const migrateLegacyLocalProgress = async (
  userId: string,
  legacy: ListedPlaybackProgress[],
  isCurrent: () => boolean,
  signal?: AbortSignal,
): Promise<boolean> => {
  if (!isCurrent()) return false;
  const response = await fetch("/api/playback/progress", {
    method: "POST",
    ...(signal ? { signal } : {}),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      entries: legacy.map((entry) => ({
        mediaType: entry.mediaType,
        contentId: entry.contentId,
        seasonNumber: entry.seasonNumber,
        episodeNumber: entry.episodeNumber,
        watchedSeconds: entry.watched,
        durationSeconds: entry.duration,
        updatedAt: entry.updatedAt,
      })),
    }),
  });

  if (!response.ok || !isCurrent()) {
    return false;
  }

  if (typeof window !== "undefined") {
    try {
      writeStorageItem(
        window.localStorage,
        migrationKeyForUser(userId),
        "true",
      );
    } catch {
      // The server write still succeeded when local storage is unavailable.
    }
    clearLegacyLocalProgress();
  }

  return true;
};

export const hydrateSignedInPlaybackLedger = async (
  userId: string,
  signal?: AbortSignal,
): Promise<void> => {
  if (!userId || signal?.aborted) {
    return;
  }

  const generation = beginSignedInLedgerHydration(userId);
  const isCurrent = () =>
    !signal?.aborted && isCurrentSignedInLedgerHydration(generation);
  const fetchOptions = signal ? { signal } : undefined;
  const response = await fetch("/api/playback/progress", fetchOptions);
  if (!response.ok || !isCurrent()) {
    return;
  }

  const payload: unknown = await response.json();
  if (!isCurrent()) return;
  const entries = entriesFromPayload(payload);

  const hasMigrated = hasMigratedForUser(userId);

  if (entries.length === 0 && !hasMigrated) {
    const legacy = readLegacyLocalProgress();
    if (legacy.length > 0) {
      const migrated = await migrateLegacyLocalProgress(
        userId,
        legacy,
        isCurrent,
        signal,
      );
      if (!migrated) {
        return;
      }

      const refreshed = await fetch("/api/playback/progress", fetchOptions);
      if (refreshed.ok) {
        const refreshedPayload: unknown = await refreshed.json();
        if (isCurrent()) {
          setSignedInLedger(entriesFromPayload(refreshedPayload), generation);
        }
        return;
      }
    }
  }

  if (isCurrent()) setSignedInLedger(entries, generation);
};
