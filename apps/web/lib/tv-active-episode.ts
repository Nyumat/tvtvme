"use client";

import type { Episode } from "@/lib/domain/typings";
import { useEpisodeStore } from "@/lib/stores/episode-store";
import { normalizeTvContentKey } from "@/lib/tv-watch-target";
import { useMemo } from "react";

/**
 * The episode the player is currently on, scoped to the tv route it belongs to.
 * `seasonNumber` is the store's display season (AniList segment for anime),
 * which can differ from the TMDB source season.
 */
export type ActiveTvEpisode = {
  episode: Episode;
  seasonNumber: number | null;
};

type ActiveEpisodeCandidate = {
  id?: number | null;
  seasonNumber?: number | null;
  episodeNumber?: number | null;
  sourceTmdbSeasonNumber?: number | null;
  sourceTmdbEpisodeNumber?: number | null;
  sourceAnilistId?: number | null;
  sourceEpisodeNumber?: number | null;
};

export function useActiveTvEpisode(
  tvId: string | null | undefined,
): ActiveTvEpisode | null {
  const selectedEpisode = useEpisodeStore((state) => state.selectedEpisode);
  const seasonNumber = useEpisodeStore((state) => state.seasonNumber);
  const storeTvShowId = useEpisodeStore((state) => state.tvShowId);

  return useMemo(() => {
    if (!selectedEpisode || seasonNumber == null || !tvId) {
      return null;
    }

    const routeKey = normalizeTvContentKey(tvId);
    const storeKey = normalizeTvContentKey(storeTvShowId ?? "");
    if (routeKey === null || storeKey === null || routeKey !== storeKey) {
      return null;
    }

    return { episode: selectedEpisode, seasonNumber };
  }, [selectedEpisode, seasonNumber, storeTvShowId, tvId]);
}

export function episodeToActiveCandidate(
  episode: Episode,
  seasonNumber: number | null,
): ActiveEpisodeCandidate {
  return {
    id: episode.id,
    seasonNumber,
    episodeNumber: episode.episode_number,
    sourceTmdbSeasonNumber: episode.sourceTmdbSeasonNumber ?? null,
    sourceTmdbEpisodeNumber: episode.sourceTmdbEpisodeNumber ?? null,
    sourceAnilistId: episode.sourceAnilistId ?? null,
    sourceEpisodeNumber: episode.sourceEpisodeNumber ?? null,
  };
}

export function isActiveEpisode(
  candidate: ActiveEpisodeCandidate,
  active: ActiveTvEpisode | null | undefined,
): boolean {
  if (!active) {
    return false;
  }

  const { episode, seasonNumber } = active;

  if (candidate.id != null && candidate.id === episode.id) {
    return true;
  }

  if (
    candidate.sourceTmdbSeasonNumber != null &&
    candidate.sourceTmdbSeasonNumber === episode.sourceTmdbSeasonNumber &&
    candidate.sourceTmdbEpisodeNumber != null &&
    candidate.sourceTmdbEpisodeNumber === episode.sourceTmdbEpisodeNumber
  ) {
    return true;
  }

  if (
    candidate.sourceAnilistId != null &&
    candidate.sourceAnilistId === episode.sourceAnilistId &&
    candidate.sourceEpisodeNumber != null &&
    candidate.sourceEpisodeNumber === episode.sourceEpisodeNumber
  ) {
    return true;
  }

  return (
    seasonNumber != null &&
    candidate.seasonNumber === seasonNumber &&
    candidate.episodeNumber === episode.episode_number
  );
}
