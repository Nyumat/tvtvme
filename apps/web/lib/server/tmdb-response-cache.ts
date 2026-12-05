import "server-only";

import { unstable_cache } from "next/cache";
import { getCoalescingMemoryCache } from "@/lib/cache/coalescing-memory-cache";

const DEFAULT_MEMORY_TTL_MS = 60 * 60 * 1000;
const DEFAULT_REVALIDATE_SECONDS = 60 * 60 * 24;

const getMemoryCache = () =>
  getCoalescingMemoryCache("tmdb-response-memory", {
    ttlMs: DEFAULT_MEMORY_TTL_MS,
    maxEntries: 500,
  });

export type TmdbResponseCacheOptions<T> = {
  cacheKey: string;
  tags: string[];
  load: () => Promise<T>;
  revalidateSeconds?: number;
  memoryFallback?: boolean;
  memoryTtlMs?: number;
  /**
   * When provided, only values passing this predicate are persisted. Failing
   * values are returned to the caller but never cached, so transient errors
   * (e.g. an upstream outage) are retried on the next request.
   */
  cacheResult?: (value: T) => boolean;
};

class TmdbResponseCacheMiss extends Error {
  constructor() {
    super("tmdb-response-cache-miss");
    this.name = "TmdbResponseCacheMiss";
  }
}

export const tmdbMovieCacheTag = (id: string | number) => `tmdb:movie:${id}`;

export const tmdbTvCacheTag = (id: string | number) => `tmdb:tv:${id}`;

export const tmdbDiscoverCacheTag = (hash: string) => `tmdb:discover:${hash}`;

export const anilistMediaCacheTag = (id: string | number) =>
  `anilist:media:${id}`;

export const getCachedTmdbResponse = async <T>({
  cacheKey,
  tags,
  load,
  revalidateSeconds = DEFAULT_REVALIDATE_SECONDS,
  memoryFallback = false,
  cacheResult,
}: TmdbResponseCacheOptions<T>): Promise<T> => {
  const memoryCache = getMemoryCache();

  if (cacheResult) {
    // A failing value is thrown through `unstable_cache` so it is not stored,
    // then surfaced back to the caller. The memory cache is skipped so a
    // transient miss cannot be memoized either.
    let missValue: T | undefined;
    const guardedLoader = unstable_cache(
      async () => {
        const value = await load();
        if (!cacheResult(value)) {
          missValue = value;
          throw new TmdbResponseCacheMiss();
        }
        return value;
      },
      [cacheKey],
      { revalidate: revalidateSeconds, tags },
    );

    try {
      return await guardedLoader();
    } catch (error) {
      if (error instanceof TmdbResponseCacheMiss) {
        return missValue as T;
      }
      throw error;
    }
  }

  const cachedLoader = unstable_cache(load, [cacheKey], {
    revalidate: revalidateSeconds,
    tags,
  });

  return memoryFallback
    ? memoryCache.load(cacheKey, cachedLoader)
    : cachedLoader();
};
