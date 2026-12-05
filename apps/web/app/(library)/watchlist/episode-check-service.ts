"use server";

import type { StoredContentRef } from "@/lib/content/content-catalog";
import type { EpisodeInfo } from "@/lib/domain/episodes";
import { checkEpisodesForShow as checkEpisodesForShowImpl } from "@/lib/server/episode-check-service";

export async function checkEpisodesForShow(
  ref: StoredContentRef,
  lastWatchedSeason: number | null,
  lastWatchedEpisode: number | null,
): Promise<EpisodeInfo | null> {
  return checkEpisodesForShowImpl(ref, lastWatchedSeason, lastWatchedEpisode);
}
