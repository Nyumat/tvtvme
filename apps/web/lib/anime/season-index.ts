import "server-only";

import {
  readBundledJson,
  SEASON_INDEX_FILE,
} from "@/lib/anime/bundled-mapping-files";
import type {
  SeasonIndex,
  SeasonIndexEntry,
} from "@/lib/anime/season-index-types";
import { seasonIndexLookupKey } from "@/lib/anime/season-index-types";
import { getCoalescingMemoryCache } from "@/lib/cache/coalescing-memory-cache";
import { applyHubDayCacheLife } from "@/lib/server/route-cache-life";
import { shareResolved } from "@/lib/server/share-resolved";

const MEMORY_TTL_MS = 60 * 60 * 24 * 1000;

const entryCache = getCoalescingMemoryCache("season-index-entries", {
  ttlMs: MEMORY_TTL_MS,
  maxEntries: 2_000,
});

let sharedSeasonIndex: Promise<SeasonIndex | null> | null = null;

const loadSeasonIndexUncached = async (): Promise<SeasonIndex | null> =>
  readBundledJson<SeasonIndex>(SEASON_INDEX_FILE);

const loadSeasonIndexCached = async (): Promise<SeasonIndex | null> => {
  "use cache";
  applyHubDayCacheLife();
  return loadSeasonIndexUncached();
};

export const getSeasonIndex = (): Promise<SeasonIndex | null> =>
  shareResolved(
    () => sharedSeasonIndex,
    (value) => {
      sharedSeasonIndex = value;
    },
    loadSeasonIndexCached,
  );

export const getSeasonIndexEntry = async (input: {
  tmdbShowId: number;
  seasonNumber: number;
}): Promise<SeasonIndexEntry | null> => {
  const cacheKey = seasonIndexLookupKey(input.tmdbShowId, input.seasonNumber);
  const cached = entryCache.get<SeasonIndexEntry | null>(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const index = await getSeasonIndex();
  if (!index || index.version !== 1) {
    entryCache.set(cacheKey, null);
    return null;
  }

  const entry = index.entries[cacheKey] ?? null;
  entryCache.set(cacheKey, entry);
  return entry;
};
