import "server-only";

import { and, eq, inArray, or } from "drizzle-orm";

import { db, playbackProgress, watchlist } from "@/db";
import { getServerSession } from "@/lib/auth/server-session";

/**
 * Show ids (from `contentIds`) the signed-in user can autoplay from a
 * show-level Play: same rule as `hasTvAutoplayEligibility` — saved progress
 * or a watchlist row. Guests resolve to none; their ledger is device-only.
 */
export async function getTvPlayEligibleIds(
  contentIds: readonly number[],
): Promise<number[]> {
  const ids = [...new Set(contentIds)].filter(
    (id) => Number.isInteger(id) && id > 0,
  );
  if (ids.length === 0) return [];

  try {
    const userId = (await getServerSession())?.user?.id;
    if (!userId) return [];

    const [progressRows, watchlistRows] = await Promise.all([
      db
        .selectDistinct({
          contentId: playbackProgress.contentId,
          anilistId: playbackProgress.anilistId,
        })
        .from(playbackProgress)
        .where(
          and(
            eq(playbackProgress.userId, userId),
            eq(playbackProgress.mediaType, "tv"),
            or(
              inArray(playbackProgress.contentId, ids),
              inArray(playbackProgress.anilistId, ids),
            ),
          ),
        ),
      db
        .select({
          contentId: watchlist.contentId,
          anilistId: watchlist.anilistId,
        })
        .from(watchlist)
        .where(
          and(
            eq(watchlist.userId, userId),
            eq(watchlist.mediaType, "tv"),
            or(
              inArray(watchlist.contentId, ids),
              inArray(watchlist.anilistId, ids),
            ),
          ),
        ),
    ]);

    const requested = new Set(ids);
    const eligible = new Set<number>();
    for (const row of [...progressRows, ...watchlistRows]) {
      if (requested.has(row.contentId)) eligible.add(row.contentId);
      if (row.anilistId != null && requested.has(row.anilistId)) {
        eligible.add(row.anilistId);
      }
    }
    return [...eligible];
  } catch (error) {
    console.error("Error reading hero play eligibility:", error);
    return [];
  }
}
