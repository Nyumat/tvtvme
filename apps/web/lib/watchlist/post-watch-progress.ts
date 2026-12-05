import { getCachedSession } from "@/lib/auth/client-session";
import { notifyPlaybackProgressSynced } from "@/lib/playback/progress-change-events";

export type PostWatchProgressInput = {
  contentId: number;
  mediaType: "movie" | "tv";
  seasonNumber?: number;
  episodeNumber?: number;
  contentCatalog?: "tmdb" | "anime" | null;
  anilistId?: number | null;
  tmdbId?: number | null;
  episodeCompleted?: boolean;
  watchedSeconds?: number;
  durationSeconds?: number;
};

export async function postWatchProgressIfSignedIn(
  input: PostWatchProgressInput,
): Promise<void> {
  const session = await getCachedSession();
  if (!session?.user?.id) {
    return;
  }

  const response = await fetch("/api/watchlist/progress", {
    method: "POST",
    keepalive: true,
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      contentId: input.contentId,
      mediaType: input.mediaType,
      ...(input.mediaType === "tv"
        ? {
            seasonNumber: input.seasonNumber,
            episodeNumber: input.episodeNumber,
          }
        : {}),
      ...(input.contentCatalog ? { contentCatalog: input.contentCatalog } : {}),
      ...(input.anilistId ? { anilistId: input.anilistId } : {}),
      ...(input.tmdbId ? { tmdbId: input.tmdbId } : {}),
      ...(input.episodeCompleted ? { episodeCompleted: true } : {}),
      ...(input.watchedSeconds != null
        ? { watchedSeconds: input.watchedSeconds }
        : {}),
      ...(input.durationSeconds != null
        ? { durationSeconds: input.durationSeconds }
        : {}),
    }),
  });
  if (!response.ok) throw new Error("Failed to save watch progress");
  notifyPlaybackProgressSynced(session.user.id);
}
