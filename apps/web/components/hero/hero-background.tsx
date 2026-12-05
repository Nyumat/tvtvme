"use client";

import { HeroBackdropImage } from "./hero-backdrop-image";
import type { useHeroScrapePlayback } from "@/hooks/use-hero-scrape-playback";
import { AmbientImdbBackdrop } from "@/components/hero/ambient-imdb-backdrop";
import { ImdbStreamVideo } from "@/components/hero/imdb-stream-video";
import { PLAYER_ENGINE_CHANGE_EVENT } from "@/hooks/use-movi-preview";
import { useValidatedHeroBackdrop } from "@/hooks/use-validated-hero-backdrop";
import { useVidsrcProgress } from "@/hooks/use-vidsrc-progress";
import type { MediaItem } from "@/lib/domain/typings";
import {
  heroBackgroundImageUrl,
  resolveHeroBackgroundImage,
} from "@/lib/hero-background-image";
import { resolveHeroTrailerPlaybackKey } from "@/lib/detail-hero-trailer";
import { readIntroDbImdbId } from "@/lib/playback/introdb";
import { type TrailerPickRow } from "@/lib/select-primary-trailer-video";
import {
  useFeatureFlags,
  useFeatureFlagsReady,
} from "@/components/providers/feature-flags-provider";
import { canOfferEmbedPlayback } from "@/lib/flags/site-flags";
import { useAppSettingsStore } from "@/lib/stores/app-settings-store";
import { useEpisodeStore } from "@/lib/stores/episode-store";
import { useRootTrailerAudioStore } from "@/lib/stores/root-trailer-audio-store";
import { isScrapeServer, useServerStore } from "@/lib/stores/server-store";
import { tmdbImage } from "@/tmdb/utils";
import {
  AnimatePresence,
  type LegacyAnimationControls,
  motion,
} from "framer-motion";
import { ChevronDown, ChevronUp } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import "@/components/media/player-surface.css";
import { logger } from "@/lib/utils";
import {
  HeroEmbedPlayerPanel,
  HeroPlaybackShell,
  HeroScrapePlayerPanel,
} from "./hero-scrape-player-panel";
import {
  HERO_YOUTUBE_CHROMELESS_BASE,
  type YouTubePlayer,
} from "./youtube-types";

export type HeroScrapePlaybackState = ReturnType<typeof useHeroScrapePlayback>;

interface HeroBackgroundProps {
  media: MediaItem;
  mediaType?: "tv" | "movie";
  isPlayingVideo: boolean;
  isPlayingTrailer: boolean;
  controls: LegacyAnimationControls;
  onTrailerEnded(): void;
  youtubePlayer: YouTubePlayer;
  setYoutubePlayer(player: YouTubePlayer): void;
  anilistId?: number | null | undefined;
  scrapePlayback: HeroScrapePlaybackState;
  trailerVideos: TrailerPickRow[];
  youtubeTrailerKey?: string;
  imdbMp4Url: string | null;
  imdbHlsUrl: string | null;
  handleImdbStreamError: () => void;
  isImdbTrailerLoading: boolean;
  isAmbientMuted: boolean;
  onAmbientAutoplayBlocked(): void;
}

export function HeroBackground({
  media,
  mediaType,
  isPlayingVideo,
  isPlayingTrailer,
  controls,
  onTrailerEnded,
  youtubePlayer,
  setYoutubePlayer,
  anilistId,
  scrapePlayback,
  trailerVideos,
  youtubeTrailerKey,
  imdbMp4Url,
  imdbHlsUrl,
  handleImdbStreamError,
  isImdbTrailerLoading,
  isAmbientMuted,
  onAmbientAutoplayBlocked,
}: HeroBackgroundProps) {
  const { getEmbedUrl } = useEpisodeStore();
  const peekTrailerActive = useRootTrailerAudioStore(
    (state) => state.peekTrailerActive,
  );
  const { vidnestContentType, animePreference } = useServerStore();
  const selectedServer = scrapePlayback.selectedServer;
  const flags = useFeatureFlags();
  const flagsReady = useFeatureFlagsReady();
  const disableHeroTrailers = useAppSettingsStore(
    (state) => state.disableHeroTrailers,
  );
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [youtubeEmbedFailed, setYoutubeEmbedFailed] = useState(false);
  const embedAllowed = canOfferEmbedPlayback({
    flagsReady,
    proxyModeOnly: flags.proxyModeOnly,
    iframeModeOnly: flags.iframeModeOnly,
  });

  const {
    resolvedMediaType,
    playbackTitle,
    buildPlaybackProgressKey,
    activeScrape,
    isDirectMode,
    directPlayback,
    sourceOverlayItems,
    handleSelectEmbedServer,
    handleSelectScrapeProvider,
    handleRetryAllScraping,
    handleScrapedPlaybackError,
    handleScrapedPlaybackStallFailover,
    handleDirectPlaybackExhausted,
    handleScrapePlaybackEnded,
    handleMediaReadyChange,
    playbackGeneration,
    awaitingAnimeCoords,
  } = scrapePlayback;

  const [mediaReady, setMediaReady] = useState(false);

  const handlePanelMediaReadyChange = useCallback(
    (generation: number, ready: boolean) => {
      setMediaReady(ready);
      handleMediaReadyChange(generation, ready);
    },
    [handleMediaReadyChange],
  );

  useEffect(() => {
    if (!isPlayingVideo) {
      setMediaReady(false);
    }
  }, [isPlayingVideo]);

  useEffect(() => {
    const handlePlayerEngineChange = () => {
      if (!isPlayingVideo) {
        return;
      }

      setMediaReady(false);
      onTrailerEnded();
    };

    window.addEventListener(
      PLAYER_ENGINE_CHANGE_EVENT,
      handlePlayerEngineChange,
      {
        capture: true,
      },
    );
    return () => {
      window.removeEventListener(
        PLAYER_ENGINE_CHANGE_EVENT,
        handlePlayerEngineChange,
        { capture: true },
      );
    };
  }, [isPlayingVideo, onTrailerEnded]);

  useVidsrcProgress();

  const [selectedTrailerIndex, setSelectedTrailerIndex] = useState(0);
  const userPickedTrailerRef = useRef(false);
  const loadedYoutubeKeyRef = useRef<string | null>(null);
  const youtubePlayerRef = useRef(youtubePlayer);
  youtubePlayerRef.current = youtubePlayer;
  const onTrailerEndedRef = useRef(onTrailerEnded);
  onTrailerEndedRef.current = onTrailerEnded;

  const selectedTrailer =
    trailerVideos[selectedTrailerIndex] ?? trailerVideos[0];
  const activeYoutubeKey = resolveHeroTrailerPlaybackKey(
    selectedTrailer?.key,
    youtubeTrailerKey,
  );
  const activeYoutubeKeyRef = useRef(activeYoutubeKey);
  activeYoutubeKeyRef.current = activeYoutubeKey;

  useLayoutEffect(() => {
    userPickedTrailerRef.current = false;
  }, [media.id]);

  useLayoutEffect(() => {
    if (isPlayingTrailer && userPickedTrailerRef.current) return;
    if (!isPlayingTrailer) {
      userPickedTrailerRef.current = false;
    }
    if (!youtubeTrailerKey) return;
    const index = trailerVideos.findIndex(
      (video) => video.key === youtubeTrailerKey,
    );
    if (index >= 0) {
      setSelectedTrailerIndex(index);
    }
  }, [isPlayingTrailer, media.id, trailerVideos, youtubeTrailerKey]);
  const useYoutubeTrailer = Boolean(activeYoutubeKey) && !youtubeEmbedFailed;
  const canSwitchTrailers = useYoutubeTrailer && trailerVideos.length > 1;
  const hasImdbStream = Boolean(imdbMp4Url || imdbHlsUrl);
  const showImdbTrailer =
    isPlayingTrailer && !useYoutubeTrailer && hasImdbStream;
  const imdbTrailerUnavailable =
    isPlayingTrailer &&
    !useYoutubeTrailer &&
    !isImdbTrailerLoading &&
    !hasImdbStream;
  const showAmbientTrailer =
    !isPlayingTrailer &&
    !isPlayingVideo &&
    hasImdbStream &&
    !disableHeroTrailers &&
    !flags.staticHeroBackdrops &&
    !prefersReducedMotion;

  useEffect(() => {
    setYoutubeEmbedFailed(false);
  }, [activeYoutubeKey]);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setPrefersReducedMotion(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  const selectedEpisode = useEpisodeStore((state) => state.selectedEpisode);
  const embedPlaybackRevision = useEpisodeStore((state) => {
    if (!state.selectedEpisode) {
      return "";
    }

    return [
      state.tvShowId,
      state.seasonNumber,
      state.selectedEpisode.id,
      state.isAnimeEpisode,
      state.anilistId,
      state.relativeEpisodeNumber,
      state.providerEpisodeNumber,
    ].join("|");
  });

  const preferPosterHero =
    typeof anilistId === "number" &&
    Number.isFinite(anilistId) &&
    anilistId > 0;

  const playbackEpisodeStillPath = isPlayingVideo
    ? selectedEpisode?.still_path
    : undefined;

  const heroImage = resolveHeroBackgroundImage(media, {
    preferPosterWhenNoBackdrop: preferPosterHero,
    episodeStillPath: playbackEpisodeStillPath,
  });
  const heroImageSrc = heroImage ? heroBackgroundImageUrl(heroImage) : null;
  const { usePosterHero, showBackdropImage } = useValidatedHeroBackdrop({
    heroImage,
    heroImageSrc,
    preferPosterWhenNoBackdrop: preferPosterHero,
  });
  const posterHeroSrc = media.poster_path
    ? tmdbImage.poster(media.poster_path, "w780")
    : heroImageSrc;
  const playbackImdbId = readIntroDbImdbId(media);

  const getVideoSrc = () => {
    const detectedMediaType = resolvedMediaType;

    if (selectedServer.id === "vidnest" && selectedServer.getVidnestUrl) {
      const episodeStore = useEpisodeStore.getState();

      if (vidnestContentType === "movie") {
        return selectedServer.getVidnestUrl(
          media.id,
          "movie",
          undefined,
          undefined,
          undefined,
        );
      }

      if (vidnestContentType === "tv") {
        if (episodeStore.selectedEpisode) {
          return selectedServer.getVidnestUrl(
            parseInt(episodeStore.tvShowId || ""),
            "tv",
            episodeStore.seasonNumber || undefined,
            episodeStore.providerEpisodeNumber ??
              episodeStore.selectedEpisode.episode_number,
            undefined,
          );
        }
        return selectedServer.getVidnestUrl(
          media.id,
          "tv",
          undefined,
          undefined,
          undefined,
        );
      }

      if (vidnestContentType === "anime") {
        if (
          episodeStore.isAnimeEpisode &&
          episodeStore.anilistId &&
          episodeStore.relativeEpisodeNumber
        ) {
          return selectedServer.getVidnestUrl(
            media.id,
            "anime",
            undefined,
            episodeStore.relativeEpisodeNumber,
            episodeStore.anilistId,
          );
        }

        const episode = episodeStore.selectedEpisode?.episode_number || 1;
        const idToUse = anilistId || media.id;
        return `https://vidnest.fun/anime/${idToUse}/${episode}/${animePreference}`;
      }

      if (vidnestContentType === "animepahe") {
        if (
          episodeStore.isAnimeEpisode &&
          episodeStore.anilistId &&
          episodeStore.relativeEpisodeNumber
        ) {
          return selectedServer.getVidnestUrl(
            media.id,
            "animepahe",
            undefined,
            episodeStore.relativeEpisodeNumber,
            episodeStore.anilistId,
          );
        }

        const episode = episodeStore.selectedEpisode?.episode_number || 1;
        const idToUse = anilistId || media.id;
        return `https://vidnest.fun/animepahe/${idToUse}/${episode}/${animePreference}`;
      }
    }

    if (detectedMediaType === "tv") {
      const episodeEmbedUrl = getEmbedUrl();
      if (episodeEmbedUrl) {
        return episodeEmbedUrl;
      }
      return "";
    }

    return selectedServer.getMovieUrl(media.id);
  };

  const embedVideoSrc = useMemo(
    () => getVideoSrc(),
    [
      animePreference,
      anilistId,
      embedPlaybackRevision,
      getEmbedUrl,
      media.id,
      resolvedMediaType,
      selectedServer,
      vidnestContentType,
    ],
  );
  const embedIframeKey = `${embedVideoSrc}-${vidnestContentType}-${animePreference}-${selectedServer.id}`;

  useEffect(() => {
    const videoId = activeYoutubeKeyRef.current;
    if (!isPlayingTrailer || !useYoutubeTrailer || !videoId) {
      const existing = youtubePlayerRef.current;
      if (existing?.destroy) {
        existing.destroy();
        youtubePlayerRef.current = null;
        setYoutubePlayer(null);
      }
      loadedYoutubeKeyRef.current = null;
      return;
    }

    let intervalId: number | null = null;
    let cancelled = false;

    const initPlayer = () => {
      if (cancelled || youtubePlayerRef.current || !window.YT?.Player) return;
      const startId = activeYoutubeKeyRef.current;
      if (!startId) return;

      try {
        loadedYoutubeKeyRef.current = startId;
        const player = new window.YT.Player("trailer-player", {
          videoId: startId,
          playerVars: {
            ...HERO_YOUTUBE_CHROMELESS_BASE,
            autoplay: 1,
            // Unmuted autoplay from this effect is outside the click gesture.
            // Start muted so the picture is allowed to play, then unmute.
            mute: 1,
          },
          events: {
            onReady: (event) => {
              const target = event.target;
              const latestId = activeYoutubeKeyRef.current;
              target?.mute?.();
              if (latestId && latestId !== startId) {
                loadedYoutubeKeyRef.current = latestId;
                target?.loadVideoById?.(latestId);
              }
              target?.playVideo?.();
              target?.unMute?.();
            },
            onStateChange: (event: { data: number }) => {
              if (event.data === 0) {
                onTrailerEndedRef.current();
              }
            },
            onError: () => {
              setYoutubeEmbedFailed(true);
            },
          },
        });
        youtubePlayerRef.current = player;
        setYoutubePlayer(player);
      } catch (error) {
        loadedYoutubeKeyRef.current = null;
        logger.error("Error initializing YouTube player", error);
        setYoutubeEmbedFailed(true);
      }
    };

    if (typeof window !== "undefined") {
      if (window.YT?.Player) {
        initPlayer();
      } else {
        intervalId = window.setInterval(() => {
          if (window.YT?.Player) {
            if (intervalId) {
              window.clearInterval(intervalId);
              intervalId = null;
            }
            initPlayer();
          }
        }, 200);
      }
    }

    return () => {
      cancelled = true;
      if (intervalId) {
        window.clearInterval(intervalId);
      }
      loadedYoutubeKeyRef.current = null;
      const existing = youtubePlayerRef.current;
      if (existing?.destroy) {
        existing.destroy();
        youtubePlayerRef.current = null;
        setYoutubePlayer(null);
      }
    };
  }, [isPlayingTrailer, setYoutubePlayer, useYoutubeTrailer]);

  useEffect(() => {
    if (!isPlayingTrailer || !activeYoutubeKey) return;
    const player = youtubePlayerRef.current;
    if (!player?.loadVideoById) return;
    if (loadedYoutubeKeyRef.current === activeYoutubeKey) return;

    loadedYoutubeKeyRef.current = activeYoutubeKey;
    try {
      // Arrow clicks settle after the gesture. Mute first so the next
      // clip is allowed to paint, then restore sound.
      player.mute?.();
      player.loadVideoById(activeYoutubeKey);
      player.playVideo?.();
      if (!peekTrailerActive) {
        player.unMute?.();
      }
    } catch (error) {
      logger.error("Error switching YouTube trailer", error);
      setYoutubeEmbedFailed(true);
    }
  }, [activeYoutubeKey, isPlayingTrailer, peekTrailerActive, youtubePlayer]);

  useEffect(() => {
    const player = youtubePlayerRef.current;
    if (!player) return;

    if (peekTrailerActive) {
      player.mute?.();
      return;
    }

    if (isPlayingTrailer) {
      player.unMute?.();
    }
  }, [peekTrailerActive, isPlayingTrailer, youtubePlayer]);

  const switchTrailer = (direction: "next" | "previous") => {
    if (!canSwitchTrailers) return;
    userPickedTrailerRef.current = true;
    setSelectedTrailerIndex((current) => {
      const delta = direction === "next" ? 1 : -1;
      return (current + delta + trailerVideos.length) % trailerVideos.length;
    });
  };

  return (
    <div className="absolute inset-0 z-0 bg-black">
      {showAmbientTrailer ? (
        <AmbientImdbBackdrop
          mp4Url={imdbMp4Url}
          hlsUrl={imdbHlsUrl}
          isMuted={isAmbientMuted}
          onAutoplayBlocked={onAmbientAutoplayBlocked}
          onError={handleImdbStreamError}
        />
      ) : null}

      {!isPlayingTrailer && heroImageSrc && (!isPlayingVideo || !mediaReady) ? (
        <div className="absolute inset-0 z-0">
          {usePosterHero && posterHeroSrc ? (
            <HeroBackdropImage
              src={posterHeroSrc}
              imageKind="poster"
              fill
              sizes="50vw"
              alt=""
              aria-hidden
              className="absolute inset-0 h-full w-full scale-110 object-cover opacity-35 blur-3xl"
            />
          ) : null}
          {showBackdropImage && heroImageSrc ? (
            <div className="absolute inset-0" data-vt-suppress-motion>
              <HeroBackdropImage
                src={heroImageSrc}
                imageKind={heroImage?.kind === "poster" ? "poster" : "backdrop"}
                fill
                sizes="100vw"
                priority
                alt={(media.title || media.name) as string}
                className="absolute inset-0 h-full w-full object-cover"
              />
            </div>
          ) : usePosterHero && posterHeroSrc ? (
            <div className="absolute inset-0" data-vt-suppress-motion>
              <HeroBackdropImage
                src={posterHeroSrc}
                imageKind="poster"
                fill
                sizes="(min-width: 1024px) 50vw, 100vw"
                priority
                alt={(media.title || media.name) as string}
                className="absolute inset-0 h-full w-full object-contain object-top"
              />
            </div>
          ) : null}
        </div>
      ) : null}

      <AnimatePresence mode="popLayout">
        <motion.div
          key={heroImage?.path ?? media.id}
          className="relative h-full w-full"
          animate={controls}
        >
          {isPlayingTrailer && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.5 }}
              className="w-full absolute z-30 px-4 sm:px-6 lg:px-8"
              style={{ top: "3.75rem", height: "calc(100% - 9.75rem)" }}
            >
              <div className="md:max-w-7xl lg:max-w-8xl mx-auto h-full">
                {useYoutubeTrailer ? (
                  <div className="relative h-full w-full overflow-hidden rounded-[1.35rem] bg-transparent">
                    <div
                      id="trailer-player"
                      className="nyumat-player-surface h-full w-full overflow-hidden"
                    />
                    {canSwitchTrailers ? (
                      <div className="absolute right-3 top-1/2 z-40 flex -translate-y-1/2 flex-col gap-2">
                        <button
                          type="button"
                          aria-label="Previous trailer"
                          onClick={() => switchTrailer("previous")}
                          className="flex size-10 items-center justify-center rounded-full border border-white/25 bg-black/55 text-white shadow-lg backdrop-blur-md transition hover:bg-black/75"
                        >
                          <ChevronUp className="size-5" aria-hidden />
                        </button>
                        <button
                          type="button"
                          aria-label="Next trailer"
                          onClick={() => switchTrailer("next")}
                          className="flex size-10 items-center justify-center rounded-full border border-white/25 bg-black/55 text-white shadow-lg backdrop-blur-md transition hover:bg-black/75"
                        >
                          <ChevronDown className="size-5" aria-hidden />
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : showImdbTrailer ? (
                  <ImdbStreamVideo
                    mp4Url={imdbMp4Url}
                    hlsUrl={imdbHlsUrl}
                    playback="controls"
                    className="nyumat-player-surface h-full w-full overflow-hidden rounded-[1.35rem] object-cover"
                    onEnded={onTrailerEnded}
                    onError={handleImdbStreamError}
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center rounded-[1.35rem] bg-transparent text-sm text-muted-foreground">
                    {imdbTrailerUnavailable
                      ? "No trailer is available for this title yet."
                      : "Loading trailer..."}
                  </div>
                )}
              </div>
            </motion.div>
          )}
          {isPlayingVideo && (
            <div
              data-hero-playback
              className="w-full absolute z-30 overflow-visible px-4 sm:px-6 lg:px-8"
              style={{ top: "3.75rem", height: "calc(100% - 13.75rem)" }}
            >
              <div className="md:max-w-7xl lg:max-w-8xl mx-auto h-full relative overflow-visible">
                <HeroPlaybackShell>
                  {isScrapeServer(selectedServer) ? (
                    <HeroScrapePlayerPanel
                      selectedServer={selectedServer}
                      scrapeStatus={activeScrape.status}
                      scrapeResult={activeScrape.result}
                      playbackManifest={activeScrape.manifest ?? null}
                      scrapeError={activeScrape.error}
                      sourceOverlayItems={sourceOverlayItems}
                      playbackTitle={playbackTitle}
                      progressKey={buildPlaybackProgressKey()}
                      imdbId={playbackImdbId}
                      isTv={resolvedMediaType === "tv"}
                      onSelectEmbedServer={handleSelectEmbedServer}
                      onSelectScrapeProvider={handleSelectScrapeProvider}
                      onRetry={handleRetryAllScraping}
                      onNextSource={
                        scrapePlayback.scrapeChrome.onFindNextSource ??
                        undefined
                      }
                      playbackGeneration={playbackGeneration}
                      onFatalError={handleScrapedPlaybackError}
                      onPlaybackStallFailover={
                        handleScrapedPlaybackStallFailover
                      }
                      onDirectPlaybackExhausted={handleDirectPlaybackExhausted}
                      onEnded={handleScrapePlaybackEnded}
                      isResolvingEpisode={awaitingAnimeCoords}
                      isDirectMode={isDirectMode}
                      directPlayback={directPlayback}
                      onMediaReadyChange={handlePanelMediaReadyChange}
                    />
                  ) : embedAllowed ? (
                    <HeroEmbedPlayerPanel
                      videoSrc={embedVideoSrc}
                      iframeKey={embedIframeKey}
                    />
                  ) : null}
                </HeroPlaybackShell>
              </div>
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
