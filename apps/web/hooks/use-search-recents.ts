"use client";

import { useCallback, useEffect, useState } from "react";

import {
  readStorageItem,
  removeStorageItem,
  writeStorageItem,
} from "@/lib/storage/legacy-key";

const MAX_RECENT_SEARCHES = 6;
export const RECENT_SEARCHES_STORAGE_KEY = "tvtvme.search.recents";

let sessionRecentSearches: string[] = [];

function readStoredRecentSearches(): string[] {
  try {
    const raw = readStorageItem(
      window.localStorage,
      RECENT_SEARCHES_STORAGE_KEY,
    );
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((value): value is string => typeof value === "string")
      .map((value) => value.trim())
      .filter(Boolean)
      .slice(0, MAX_RECENT_SEARCHES);
  } catch {
    return [];
  }
}

function writeStoredRecentSearches(searches: string[]) {
  try {
    if (searches.length === 0) {
      removeStorageItem(window.localStorage, RECENT_SEARCHES_STORAGE_KEY);
    } else {
      writeStorageItem(
        window.localStorage,
        RECENT_SEARCHES_STORAGE_KEY,
        JSON.stringify(searches),
      );
    }
  } catch {
    // Storage can be unavailable (private mode, quota) — recents stay in-memory.
  }
}

export function useSearchRecents(enabled: boolean) {
  const [recentSearches, setRecentSearches] = useState<string[]>(
    enabled ? sessionRecentSearches : [],
  );

  // Recents used to live only in a module variable, so a reload wiped them.
  // Hydrate from localStorage once on mount and keep both in sync on writes.
  useEffect(() => {
    if (!enabled) return;
    const stored = readStoredRecentSearches();
    if (stored.length === 0) return;
    sessionRecentSearches = stored;
    setRecentSearches(stored);
  }, [enabled]);

  const saveRecentSearch = useCallback(
    (trimmedQuery: string) => {
      if (!enabled) {
        return;
      }

      setRecentSearches((currentRecentSearches) => {
        const nextRecentSearches = [
          trimmedQuery,
          ...currentRecentSearches.filter(
            (recentSearch) =>
              recentSearch.toLowerCase() !== trimmedQuery.toLowerCase(),
          ),
        ].slice(0, MAX_RECENT_SEARCHES);

        sessionRecentSearches = nextRecentSearches;
        writeStoredRecentSearches(nextRecentSearches);
        return nextRecentSearches;
      });
    },
    [enabled],
  );

  const clearRecentSearches = useCallback(() => {
    sessionRecentSearches = [];
    writeStoredRecentSearches([]);
    setRecentSearches([]);
  }, []);

  return {
    recentSearches,
    saveRecentSearch,
    clearRecentSearches,
  };
}
