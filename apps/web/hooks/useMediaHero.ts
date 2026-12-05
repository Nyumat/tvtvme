"use client";

import type { YouTubePlayer } from "@/components/hero/youtube-types";
import { useAdblockGateAction } from "@/components/providers/adblock-gate-provider";
import { useMediaVideosQuery } from "@/hooks/use-media-videos-query";
import {
  prefetchTrailerStream,
  useImdbTrailerStream,
} from "@/hooks/use-imdb-trailer-stream";
import {
  detailHeroCanOfferTrailer,
  extractDetailHeroTrailerVideos,
  readDetailHeroImdbStreamSource,
  resolveDetailHeroYoutubeTrailerKey,
} from "@/lib/detail-hero-trailer";
import { useEpisodeStore } from "@/lib/stores/episode-store";
import type { MediaItem } from "@/lib/domain/typings";
import { isTVShow } from "@/lib/domain/typings";
import { LegacyAnimationControls, useAnimation } from "framer-motion";
import { stabilizeScrollTop } from "@/components/layout/route-scroll-reset";
import { hasPlayIntent } from "@/lib/playback/detail-autoplay-href";
import { usePlayIntentStore } from "@/lib/stores/play-intent-store";
import { tvPlayTargetQueryOptions } from "@/lib/playback/tv-play-target-query";
import { resolveEpisodeAnimeSelection } from "@/lib/anime/episode-playback-source";
import { useFeatureFlagsReady } from "@/components/providers/feature-flags-provider";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { usePathname, useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { WatchlistItem } from "@/lib/domain/watchlist";
import type { TrailerPickRow } from "@/lib/select-primary-trailer-video";
import { useLocalTvWatchCoords } from "@/hooks/use-local-tv-watch-coords";
import {
  hasTvAutoplayEligibility,
  isTvCoordsWatchTarget,
  linkedEpisodeCoords,
  resolveTvWatchTarget,
  type LocalTvWatchCoords,
} from "@/lib/tv-watch-target";

export interface UseMediaHeroState {
  currentItemIndex: number;
  isPlayingVideo: boolean;
  isPlayingTrailer: boolean;
  youtubePlayer: YouTubePlayer;
  historyLength: number;
}

export interface UseMediaHeroComputed {
  currentItem: MediaItem | undefined;
  controls: LegacyAnimationControls;
  mediaType: "tv" | "movie" | undefined;
}

export interface UseMediaHeroActions {
  handleNext: () => void;
  handleWatch: (options?: { skipAdblockCheck?: boolean }) => void;
  handlePlayTrailer: () => void;
  handleTrailerEnded: () => void;
  setYoutubePlayer: (player: YouTubePlayer) => void;
}

export interface UseMediaHeroOptions {
  media: MediaItem[];
  noSlide?: boolean;
  isWatch?: boolean;
  passedMediaType?: "tv" | "movie";
  anilistId?: number | null | undefined;
  watchlistItem?: WatchlistItem | null;
  watchlistResolved?: boolean;
  onPlaybackStart?: () => void;
  onPlaybackStop?: () => void;
}

export interface UseMediaHeroReturn
  extends UseMediaHeroState,
    UseMediaHeroComputed,
    UseMediaHeroActions {
  canPlayTrailer: boolean;
  trailerVideos: TrailerPickRow[];
  youtubeTrailerKey: string | undefined;
  imdbMp4Url: string | null;
  imdbHlsUrl: string | null;
  handleImdbStreamError: () => void;
  isImdbTrailerLoading: boolean;
}

export const useMediaHero = ({
  media,
  noSlide,
  isWatch = false,
  passedMediaType,
  anilistId,
  watchlistItem,
  watchlistResolved = true,
  onPlaybackStart,
  onPlaybackStop,
}: UseMediaHeroOptions): UseMediaHeroReturn => {
  const [currentItemIndex, setCurrentItemIndex] = useState<number>(0);
  const [isPlayingVideo, setIsPlayingVideo] = useState<boolean>(false);
  const [isPlayingTrailer, setIsPlayingTrailer] = useState<boolean>(false);
  const [youtubePlayer, setYoutubePlayer] = useState<YouTubePlayer>(null);
  const historyLength =
    typeof window !== "undefined" ? window.history.length : 2;
  const controls = useAnimation();
  const gateAction = useAdblockGateAction();
  const queryClient = useQueryClient();
  const flagsReady = useFeatureFlagsReady();

  const searchParams = useSearchParams();
  const pathname = usePathname();
  const autoplayHandledRef = useRef(false);

  useEffect(() => {
    autoplayHandledRef.current = false;
  }, [pathname]);

  const handleNext = useCallback(() => {
    setCurrentItemIndex((prevIndex) =>
      prevIndex === media.length - 1 ? 0 : prevIndex + 1,
    );
    onPlaybackStop?.();
    setIsPlayingVideo(false);
    setIsPlayingTrailer(false);
  }, [media.length, onPlaybackStop]);

  useEffect(() => {
    if (!isPlayingVideo && !noSlide && !isWatch && !isPlayingTrailer) {
      const interval = setInterval(() => {
        handleNext();
      }, 7000);
      return () => clearInterval(interval);
    }
  }, [isPlayingVideo, noSlide, isWatch, isPlayingTrailer, handleNext]);

  const currentItem = useMemo(
    () => media[currentItemIndex],
    [media, currentItemIndex],
  );
  const localTvCoords = useLocalTvWatchCoords(currentItem?.id ?? 0);

  const mediaType = useMemo((): "tv" | "movie" | undefined => {
    if (passedMediaType) return passedMediaType;
    if (pathname.includes("/tvshows/")) return "tv";
    if (pathname.includes("/movies/")) return "movie";
    if (pathname.includes("/watch/")) {
      const currentMedia = media[currentItemIndex];
      if (currentMedia) {
        return isTVShow(currentMedia) ? "tv" : "movie";
      }
    }
    return undefined;
  }, [passedMediaType, pathname, media, currentItemIndex]);

  const initialTrailerVideos = useMemo(
    () => extractDetailHeroTrailerVideos(currentItem?.videos),
    [currentItem?.videos],
  );

  const videosQueryEnabled = Boolean(
    mediaType && currentItem?.id && Number.isInteger(currentItem.id),
  );

  const trailerVideosQuery = useMediaVideosQuery(
    mediaType ?? "movie",
    currentItem?.id ?? 0,
    initialTrailerVideos,
    videosQueryEnabled,
  );

  const trailerVideos = trailerVideosQuery.data ?? initialTrailerVideos;

  const youtubeTrailerKey = useMemo(
    () => resolveDetailHeroYoutubeTrailerKey(currentItem, trailerVideos),
    [currentItem, trailerVideos],
  );

  const imdbStreamSource = useMemo(
    () => readDetailHeroImdbStreamSource(currentItem, mediaType),
    [currentItem, mediaType],
  );

  // YouTube used to skip this fetch. The file is the hero backdrop, and the
  // fallback when an embed errors.
  const wantsImdbStream = Boolean(imdbStreamSource);

  useEffect(() => {
    if (!videosQueryEnabled || !wantsImdbStream || !imdbStreamSource) {
      return;
    }
    prefetchTrailerStream(imdbStreamSource);
  }, [videosQueryEnabled, wantsImdbStream, imdbStreamSource]);

  const imdbStreamEnabled = wantsImdbStream;

  const {
    mp4Url: imdbMp4Url,
    hlsUrl: imdbHlsUrl,
    status: imdbStreamStatus,
    handleStreamError: handleImdbStreamError,
  } = useImdbTrailerStream(imdbStreamSource, imdbStreamEnabled, {
    initialStreamDelayMs: isPlayingTrailer ? 0 : 2500,
  });

  const isImdbTrailerLoading =
    isPlayingTrailer &&
    !youtubeTrailerKey &&
    imdbStreamStatus === "loading" &&
    !imdbMp4Url &&
    !imdbHlsUrl;

  const canPlayTrailer = useMemo(
    () =>
      detailHeroCanOfferTrailer({
        youtubeKey: youtubeTrailerKey,
        streamSource: imdbStreamSource,
        imdbStreamReady: imdbStreamStatus === "ready",
        imdbHasStream: Boolean(imdbMp4Url || imdbHlsUrl),
      }),
    [
      youtubeTrailerKey,
      imdbStreamSource,
      imdbStreamStatus,
      imdbMp4Url,
      imdbHlsUrl,
    ],
  );

  const startPlayback = useCallback(() => {
    setIsPlayingTrailer(false);
    setIsPlayingVideo(true);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("tvtvme:watch-intent"));
    }
    onPlaybackStart?.();
  }, [onPlaybackStart]);

  const handleWatch = useCallback(
    (options?: { skipAdblockCheck?: boolean }) => {
      if (options?.skipAdblockCheck) {
        startPlayback();
        return;
      }

      gateAction(startPlayback);
    },
    [gateAction, startPlayback],
  );

  useLayoutEffect(() => {
    if (!isWatch) return;
    if (searchParams.get("autoplay") === "true") {
      const stabilize = stabilizeScrollTop();
      return () => stabilize.cancel();
    }
    if (typeof window !== "undefined" && hasPlayIntent(pathname)) {
      const stabilize = stabilizeScrollTop();
      return () => stabilize.cancel();
    }
    return;
  }, [searchParams, pathname, isWatch]);

  useEffect(() => {
    const urlAutoplay = searchParams.get("autoplay") === "true";
    const storeIntent =
      !urlAutoplay && typeof window !== "undefined" && hasPlayIntent(pathname);
    const shouldAutoplay = urlAutoplay || storeIntent;
    if (!shouldAutoplay || !isWatch || autoplayHandledRef.current) return;
    if (!watchlistResolved || !flagsReady) return;

    let stabilize: { cancel: () => void } | null = null;
    let cancelled = false;

    const stripAutoplayParam = () => {
      autoplayHandledRef.current = true;
      usePlayIntentStore.getState().consumePlay(pathname);
      const params = new URLSearchParams(searchParams.toString());
      if (!params.has("autoplay")) return;
      params.delete("autoplay");
      const newSearch = params.toString();
      const nextUrl = `${pathname}${newSearch ? `?${newSearch}` : ""}`;
      window.history.replaceState(window.history.state, "", nextUrl);
    };

    const maybeAutoplay = async () => {
      const isTvAutoplay = passedMediaType === "tv" && currentItem;
      const tvLocalCoords: LocalTvWatchCoords | null =
        currentItem && localTvCoords ? localTvCoords : null;
      const playbackCoords =
        (urlAutoplay ? linkedEpisodeCoords(searchParams) : null) ??
        tvLocalCoords;

      if (isTvAutoplay && !urlAutoplay && storeIntent) {
        const pending = usePlayIntentStore.getState().target;
        if (pending?.kind === "tv" && !pending.eligible) {
          stripAutoplayParam();
          return;
        }
      }

      if (
        isTvAutoplay &&
        !hasTvAutoplayEligibility(watchlistItem, playbackCoords)
      ) {
        stripAutoplayParam();
        return;
      }

      if (isTvAutoplay) {
        const episodeState = useEpisodeStore.getState();
        const watchTarget = resolveTvWatchTarget(
          currentItem.id,
          episodeState,
          watchlistItem,
          null,
          null,
          playbackCoords,
        );

        if (watchTarget?.source !== "selection") {
          const coords =
            watchTarget && isTvCoordsWatchTarget(watchTarget)
              ? {
                  seasonNumber: watchTarget.seasonNumber,
                  episodeNumber: watchTarget.episodeNumber,
                }
              : null;
          const target = await queryClient
            .fetchQuery(
              tvPlayTargetQueryOptions(queryClient, {
                contentId: currentItem.id,
                pagePathname: pathname,
                coords,
              }),
            )
            .catch(() => null);
          if (cancelled) return;

          if (target?.kind !== "ready") {
            stripAutoplayParam();
            toast.message(
              target?.kind === "caught-up"
                ? "You're all caught up. Pick an episode to rewatch."
                : "Couldn't find your episode. Pick one from the list.",
            );
            return;
          }

          const embeddedSelection = resolveEpisodeAnimeSelection(
            target.episode,
            { animeSeasonNumber: target.seasonNumber },
          );
          episodeState.setSelectedEpisode(
            target.episode,
            currentItem.id.toString(),
            target.seasonNumber,
            embeddedSelection?.animeInfo,
            true,
            target.seasonEpisodes,
            embeddedSelection?.mapping,
          );
        }
      }

      if (cancelled) return;

      autoplayHandledRef.current = true;
      handleWatch({ skipAdblockCheck: true });
      stripAutoplayParam();
      stabilize = stabilizeScrollTop();
    };

    void maybeAutoplay();
    return () => {
      cancelled = true;
      stabilize?.cancel();
    };
  }, [
    searchParams,
    isWatch,
    pathname,
    passedMediaType,
    currentItem,
    anilistId,
    handleWatch,
    watchlistItem,
    watchlistResolved,
    flagsReady,
    localTvCoords,
    queryClient,
  ]);

  const handlePlayTrailer = useCallback(() => {
    if (!canPlayTrailer) {
      return;
    }

    setIsPlayingTrailer(true);
  }, [canPlayTrailer]);

  const handleTrailerEnded = useCallback(() => {
    onPlaybackStop?.();
    setIsPlayingTrailer(false);
    setIsPlayingVideo(false);
  }, [onPlaybackStop]);

  return {
    currentItemIndex,
    isPlayingVideo,
    isPlayingTrailer,
    youtubePlayer,
    historyLength,
    currentItem,
    controls,
    mediaType,
    handleNext,
    handleWatch,
    handlePlayTrailer,
    handleTrailerEnded,
    setYoutubePlayer,
    canPlayTrailer,
    trailerVideos,
    youtubeTrailerKey,
    imdbMp4Url,
    imdbHlsUrl,
    handleImdbStreamError,
    isImdbTrailerLoading,
  };
};

export type UseMediaHero = typeof useMediaHero;
