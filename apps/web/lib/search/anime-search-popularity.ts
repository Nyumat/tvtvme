import "server-only";

import type { MediaItem } from "@/lib/domain/typings";
import { runInChunks } from "@/lib/server/chunked-parallel";
import {
  getCachedTmdbResponse,
  tmdbMovieCacheTag,
  tmdbTvCacheTag,
} from "@/lib/server/tmdb-response-cache";
import { tmdb } from "@/tmdb/api";

/** Replace anime audience counts with comparable TMDB search popularity. */
export const enrichAnimeSearchPopularity = (
  items: MediaItem[],
): Promise<MediaItem[]> =>
  runInChunks(
    items,
    async (item) => {
      const fallback = { ...item, popularity: 0 };
      if (
        item.isAniListFallback ||
        !Number.isInteger(item.id) ||
        item.id <= 0
      ) {
        return fallback;
      }
      if (item.media_type !== "movie" && item.media_type !== "tv")
        return fallback;
      const mediaType = item.media_type;
      try {
        const popularity = await getCachedTmdbResponse({
          cacheKey: `tmdb:${mediaType}:${item.id}:search-popularity`,
          tags: [
            mediaType === "movie"
              ? tmdbMovieCacheTag(item.id)
              : tmdbTvCacheTag(item.id),
          ],
          revalidateSeconds: 3600,
          memoryFallback: true,
          load: async () => {
            const detail =
              mediaType === "movie"
                ? await tmdb.movie.detail({ id: item.id })
                : await tmdb.tv.detail({ id: item.id });
            return Number.isFinite(detail.popularity)
              ? Math.max(0, detail.popularity)
              : 0;
          },
        });
        return { ...item, popularity };
      } catch {
        // Never fall back to the original AniList user count.
        return fallback;
      }
    },
    8,
  );
