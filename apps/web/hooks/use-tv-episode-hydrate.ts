"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef } from "react";

import type { WatchlistItem } from "@/lib/domain/watchlist";
import type { Episode } from "@/lib/domain/typings";
import { tvPlayTargetQueryOptions } from "@/lib/playback/tv-play-target-query";
import { useEpisodeStore } from "@/lib/stores/episode-store";
import { useLocalTvWatchCoords } from "@/hooks/use-local-tv-watch-coords";
import {
  isSameTvWatchTarget,
  isTvCoordsWatchTarget,
  resolveTvWatchTarget,
} from "@/lib/tv-watch-target";
import { resolveEpisodeAnimeSelection } from "@/lib/anime/episode-playback-source";

type UseTvEpisodeHydrateOptions = {
  mediaId: number;
  mediaType?: "tv" | "movie";
  watchlistItem?: WatchlistItem | null;
  initialEpisode?: Episode | null;
  initialSeasonNumber?: number | null;
};

export function useTvEpisodeHydrate({
  mediaId,
  mediaType,
  watchlistItem,
  initialEpisode,
  initialSeasonNumber,
}: UseTvEpisodeHydrateOptions) {
  const { selectedEpisode, tvShowId, seasonNumber, setSelectedEpisode } =
    useEpisodeStore();
  const localCoords = useLocalTvWatchCoords(mediaId);
  const hydrateGenerationRef = useRef(0);

  const target = useMemo(() => {
    if (mediaType !== "tv") {
      return null;
    }

    return resolveTvWatchTarget(
      mediaId,
      { selectedEpisode, tvShowId, seasonNumber },
      watchlistItem,
      initialEpisode,
      initialSeasonNumber,
      localCoords,
    );
  }, [
    initialEpisode,
    initialSeasonNumber,
    localCoords,
    mediaId,
    mediaType,
    seasonNumber,
    selectedEpisode,
    tvShowId,
    watchlistItem,
  ]);

  const contentIdStr = mediaId.toString();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const shouldSkipHydrate =
    target != null &&
    !isTvCoordsWatchTarget(target) &&
    isSameTvWatchTarget(
      target,
      { selectedEpisode, tvShowId, seasonNumber },
      mediaId,
    );
  const coordsTarget = target && isTvCoordsWatchTarget(target) ? target : null;

  // Saved coords may point at a finished episode; hydrate what Play will
  // actually start so the label, prefetch, and playback agree.
  const playTargetQuery = useQuery({
    ...tvPlayTargetQueryOptions(queryClient, {
      contentId: mediaId,
      pagePathname: pathname,
      coords: coordsTarget
        ? {
            seasonNumber: coordsTarget.seasonNumber,
            episodeNumber: coordsTarget.episodeNumber,
          }
        : null,
    }),
    enabled: mediaType === "tv" && coordsTarget != null && !shouldSkipHydrate,
  });

  useEffect(() => {
    const generation = ++hydrateGenerationRef.current;

    if (mediaType !== "tv" || !target || shouldSkipHydrate) {
      return;
    }

    const isStale = () => generation !== hydrateGenerationRef.current;

    const matchesTarget = () => {
      const state = useEpisodeStore.getState();
      return isSameTvWatchTarget(
        target,
        {
          selectedEpisode: state.selectedEpisode,
          tvShowId: state.tvShowId,
          seasonNumber: state.seasonNumber,
        },
        mediaId,
      );
    };

    if (isTvCoordsWatchTarget(target)) {
      const playTarget = playTargetQuery.data;
      if (playTarget?.kind !== "ready" || isStale()) {
        return;
      }

      const embeddedSelection = resolveEpisodeAnimeSelection(
        playTarget.episode,
        { animeSeasonNumber: playTarget.seasonNumber },
      );

      // Hydration is not a viewing choice; leave last-episode memory alone.
      setSelectedEpisode(
        playTarget.episode,
        contentIdStr,
        playTarget.seasonNumber,
        embeddedSelection?.animeInfo,
        true,
        playTarget.seasonEpisodes,
        embeddedSelection?.mapping,
        false,
      );
      return;
    }

    if (isStale() || matchesTarget()) {
      return;
    }

    const embeddedSelection = resolveEpisodeAnimeSelection(target.episode, {
      animeSeasonNumber: target.seasonNumber,
    });

    setSelectedEpisode(
      target.episode,
      contentIdStr,
      target.seasonNumber,
      embeddedSelection?.animeInfo,
      true,
      undefined,
      embeddedSelection?.mapping,
    );
  }, [
    contentIdStr,
    mediaId,
    mediaType,
    playTargetQuery.data,
    setSelectedEpisode,
    shouldSkipHydrate,
    target,
  ]);
}
