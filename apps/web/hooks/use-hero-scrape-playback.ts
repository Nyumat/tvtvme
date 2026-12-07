"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import {
  useFeatureFlags,
  useFeatureFlagsReady,
} from "@/components/providers/feature-flags-provider";
import { useTvDetailCatalog } from "@/hooks/use-tv-detail-catalog";
import {
  canOfferEmbedPlayback,
  getAnimePlaybackProviderOrders,
  getTmdbScrapeProviderMenuOrder,
  isAnimeScrapeProviderEnabled,
  isEmbedProviderEnabled,
  orderVideoServersByMenu,
  isTmdbScrapeProviderEnabled,
} from "@/lib/flags/site-flags";
import { prefetchDirectPlaybackPlayer } from "@/lib/direct/prefetch-playback-player";
import {
  isAnimeFirstPlayback,
  shouldAllowTmdbOnlyScrape,
  shouldHoldAnimePlaybackStart,
} from "@/lib/anime/anime-playback-policy";
import { scrapeSessionKeyFor } from "@/lib/anime/scrape-start-gate";
import { prefetchMoviScrapePlayer } from "@/lib/scrape/prefetch-scrape-player";
import {
  canPrefetchPlayback,
  PLAYBACK_PREFETCH_INTENT_EVENT,
} from "@/lib/player/prefetch-policy";
import { warmScrapePlaybackStart } from "@/lib/scrape/client-playback-warm";
import { prefetchDirectStreamDiscovery } from "@/lib/direct/stream-discovery-cache";
import { logSourceResolveTelemetry } from "@/lib/playback/source-resolve-telemetry";
import { toPlayableManifestFromDirect } from "@/lib/playback/to-playable-manifest";
import type { HeroScrapeChrome } from "@/components/hero/hero-scrape-types";
import { flushPlaybackProgress } from "@/lib/playback/progress-flush";
import {
  animeEpisodeKeyFor,
  useAnimePlaybackScrape,
} from "@/hooks/use-anime-playback-scrape";
import type { PlaybackPrefetchHandle } from "@/hooks/use-playback-resolve";
import { probeCapSession } from "@/lib/cap/client";
import { resolveAdjacentEpisodeTargets } from "@/lib/playback/adjacent-episodes";
import { useDirectPlayback } from "@/hooks/use-direct-movie-playback";
import { useScrape } from "@/hooks/use-scrape";
import { useServerAvailabilityQuery } from "@/hooks/use-server-availability-query";
import { detectMediaType } from "@/lib/media/detect-media-type";
import { normalizeTvContentKey } from "@/lib/tv-watch-target";
import {
  excludeDirectScrapeProvider,
  isDirectPlaybackEligible,
  resolveTvPlaybackTmdbId,
} from "@/lib/tv-playback-tmdb-id";
import { formatPlaybackTitle } from "@/lib/playback/playback-title";
import type { PlaybackProgressKey } from "@/lib/playback/progress-storage";
import {
  buildAnimePlaybackProviderOrder,
  buildGroupedAnimePlaybackProviderOptions,
  filterAnimePlaybackProvidersForInput,
  withManualDirectMenuOption,
} from "@/lib/providers/anime-playback-chain";
import { type AnimePlaybackScrapeProviderId } from "@/lib/providers/registry";
import type { ScrapeItem, ScrapeProviderId } from "@/lib/scrape/types";
import { animeScrapeMediaKeyFor } from "@/lib/scrape/anime/types";
import { buildSourceOverlayItems } from "@/lib/scrape/source-overlay";
import { resolveNextProviderId } from "@/lib/scrape/next-provider";
import {
  SCRAPE_PROVIDER_OPTIONS,
  scrapeMediaKeyFor,
  type ScrapeMediaInput,
} from "@/lib/scrape/types";
import type { ServerAvailabilityInput } from "@/lib/stores/embed-server-store";
import { resolveEffectiveSettings } from "@/lib/flags/effective-settings";
import { usePlaybackModeStore } from "@/lib/stores/playback-mode-store";
import { useAppSettingsStore } from "@/lib/stores/app-settings-store";
import { useEpisodeStore } from "@/lib/stores/episode-store";
import {
  isScrapeServer,
  scrapeServer,
  useServerStore,
  videoServers,
} from "@/lib/stores/server-store";
import type { MediaItem } from "@/lib/domain/typings";
import {
  tvCompleteMediaFromRecord,
  type ContinueWatchingCompleteMedia,
} from "@/lib/playback/continue-watching-complete";
import { usePlaybackCompleteActions } from "@/hooks/use-playback-complete-actions";
import { postWatchProgressIfSignedIn } from "@/lib/watchlist/post-watch-progress";

const NO_SCRAPE_ITEMS: ScrapeItem[] = [];

type SourcePrefetchStep = {
  key: string;
  start: () => PlaybackPrefetchHandle;
  warmMedia: boolean;
};

type UseHeroScrapePlaybackOptions = {
  media: MediaItem;
  mediaType?: "tv" | "movie";
  isPlayingVideo: boolean;
};

export function useHeroScrapePlayback({
  media,
  mediaType,
  isPlayingVideo,
}: UseHeroScrapePlaybackOptions) {
  const {
    selectedEpisode,
    tvShowId,
    seasonNumber,
    providerEpisodeNumber,
    isAnimeEpisode,
    anilistId: episodeAnilistId,
    relativeEpisodeNumber,
    animeSeasonNumber,
    mappingConfidence,
    isAdultAnime,
    anilistGenres: episodeAnilistGenres,
    defaultAnilistId,
    animeCoordsStatus,
    playbackTmdbTvId,
    seasonEpisodes,
    animeSegmentStart,
    animeSegmentEnd,
    advanceToNextEpisode,
  } = useEpisodeStore();
  const {
    selectedServer: storedSelectedServer,
    setSelectedServer,
    availableServerIds,
    unavailableServerIds,
  } = useServerStore();
  const playbackAudio = useAppSettingsStore((state) => state.playbackAudio);
  const flags = useFeatureFlags();
  const flagsReady = useFeatureFlagsReady();
  // Use the displayed episode, not asynchronously resolved provider coordinates.
  const contextMediaType = detectMediaType({ media, mediaType });
  const playbackContextKey =
    contextMediaType === "tv"
      ? `tv:${media.id}:${tvShowId ?? ""}:${seasonNumber ?? ""}:${selectedEpisode?.episode_number ?? providerEpisodeNumber ?? relativeEpisodeNumber ?? ""}`
      : `movie:${media.id}`;
  const playbackContext = usePlaybackModeStore(
    (state) => state.playbackContextKey,
  );
  const defaultPlayback = resolveEffectiveSettings(flags);
  const selectedServer =
    playbackContext === playbackContextKey
      ? storedSelectedServer
      : defaultPlayback.selectedServer;

  const wasPlayingRef = useRef(false);
  useEffect(() => {
    if (!flagsReady) return;
    const stopped = wasPlayingRef.current && !isPlayingVideo;
    wasPlayingRef.current = isPlayingVideo;
    const current = usePlaybackModeStore.getState();
    if (current.playbackContextKey === playbackContextKey && !stopped) return;
    usePlaybackModeStore.setState({
      playbackContextKey,
      selectedServer: defaultPlayback.selectedServer,
      hasUserSelectedPlaybackServer: false,
    });
    useAppSettingsStore.getState().setNoAdsMode(defaultPlayback.noAdsMode);
    setMovieScrapeOverride(null);
    setScrapeProviderPreference(null);
  }, [
    flagsReady,
    isPlayingVideo,
    playbackContextKey,
    defaultPlayback.selectedServer,
    defaultPlayback.noAdsMode,
  ]);

  useEffect(
    () => () => {
      if (
        usePlaybackModeStore.getState().playbackContextKey ===
        playbackContextKey
      ) {
        usePlaybackModeStore.setState({ playbackContextKey: null });
      }
    },
    [playbackContextKey],
  );

  const embedAllowed = canOfferEmbedPlayback({
    flagsReady,
    proxyModeOnly: flags.proxyModeOnly,
    iframeModeOnly: flags.iframeModeOnly,
  });
  const tvDetailCatalog = useTvDetailCatalog();
  const animePlaybackProviderOrders = useMemo(
    () => getAnimePlaybackProviderOrders(flags),
    [flags],
  );
  const tmdbScrapeProviderOrder = useMemo(
    () => getTmdbScrapeProviderMenuOrder(flags),
    [flags],
  );

  const filterProviderOptions = useCallback(
    <T extends { providerId: string; group?: "anime" | "tmdb" }>(
      options: readonly T[],
    ): T[] =>
      options.filter((provider) => {
        if ("group" in provider && provider.group === "anime") {
          return isAnimeScrapeProviderEnabled(flags, provider.providerId);
        }
        return isTmdbScrapeProviderEnabled(flags, provider.providerId);
      }),
    [flags],
  );

  const filterProviderOrder = useCallback(
    (order: readonly AnimePlaybackScrapeProviderId[] | ScrapeProviderId[]) =>
      order.filter((providerId) => {
        if (providerId in flags.animeScrapeProviders) {
          return isAnimeScrapeProviderEnabled(flags, providerId);
        }
        return isTmdbScrapeProviderEnabled(flags, providerId);
      }),
    [flags],
  );

  const scrapeFallbackContextRef = useRef({
    isPlayingVideo,
    isDirectMode: false,
    selectedServer,
    getCurrentMediaKey: () => null as string | null,
  });
  const scrapeFallbackHandledRef = useRef<string | null>(null);
  const animeDirectFallbackRef = useRef({
    isAnimeScrapeMode: false,
    directAvailable: false,
    usesDirectPlayback: false,
    mappingConfidence: null as "high" | "low" | null,
  });
  const usesDirectPlaybackRef = useRef(false);

  const recoverAnimeProvidersFailure = useCallback(() => {
    const ctx = scrapeFallbackContextRef.current;
    if (
      !ctx.isPlayingVideo ||
      !isScrapeServer(ctx.selectedServer) ||
      ctx.isDirectMode
    ) {
      return;
    }

    const mediaKey = ctx.getCurrentMediaKey();
    if (!mediaKey || scrapeFallbackHandledRef.current === mediaKey) {
      return;
    }

    const {
      isAnimeScrapeMode: animeMode,
      directAvailable,
      usesDirectPlayback: onDirect,
      mappingConfidence: fallbackMappingConfidence,
    } = animeDirectFallbackRef.current;
    if (animeMode && directAvailable && !onDirect) {
      scrapeFallbackHandledRef.current = mediaKey;
      setScrapeProviderPreference("direct");
      animePlaybackScrapeRef.current.stopScraping();
      lastScrapeMediaKeyRef.current = null;
      void directPlaybackRef.current.loadStreams();
      toast.message(
        fallbackMappingConfidence === "low"
          ? "Anime sources unavailable — trying Direct. Episode numbering may not match."
          : "Anime sources unavailable — trying Direct.",
      );
      return;
    }
  }, []);

  const mediaScrape = useScrape();
  const animePlaybackScrape = useAnimePlaybackScrape({
    onAllProvidersFailed: recoverAnimeProvidersFailure,
  });

  const mediaScrapeRef = useRef(mediaScrape);
  mediaScrapeRef.current = mediaScrape;
  const animePlaybackScrapeRef = useRef(animePlaybackScrape);
  animePlaybackScrapeRef.current = animePlaybackScrape;

  const retainMediaDiscovery = mediaScrape.retainDiscovery;
  const retainAnimeDiscovery = animePlaybackScrape.retainDiscovery;
  useEffect(() => {
    const releaseMedia = retainMediaDiscovery();
    const releaseAnime = retainAnimeDiscovery();
    return () => {
      releaseMedia();
      releaseAnime();
    };
  }, [retainAnimeDiscovery, retainMediaDiscovery]);

  const lastScrapeMediaKeyRef = useRef<string | null>(null);
  const [storedMovieScrapeOverride, setMovieScrapeOverride] =
    useState<ScrapeProviderId | null>(null);
  const [storedScrapeProviderPreference, setScrapeProviderPreference] =
    useState<string | null>(null);
  const movieScrapeOverride =
    playbackContext === playbackContextKey ? storedMovieScrapeOverride : null;
  const scrapeProviderPreference =
    playbackContext === playbackContextKey
      ? storedScrapeProviderPreference
      : null;
  const isScrapeMode = isScrapeServer(selectedServer);

  const isAnimeScrapeMode =
    isAnimeEpisode &&
    typeof episodeAnilistId === "number" &&
    episodeAnilistId > 0 &&
    typeof relativeEpisodeNumber === "number" &&
    relativeEpisodeNumber > 0;

  const animeFirstPlayback = useMemo(
    () => isAnimeFirstPlayback(tvDetailCatalog, defaultAnilistId),
    [defaultAnilistId, tvDetailCatalog],
  );

  const animePlaybackHoldInput = useMemo(
    () => ({
      animeFirst: animeFirstPlayback,
      hasSelectedEpisode: Boolean(selectedEpisode),
      animeCoordsReady: isAnimeScrapeMode,
      animeCoordsStatus,
    }),
    [animeCoordsStatus, animeFirstPlayback, isAnimeScrapeMode, selectedEpisode],
  );

  const awaitingAnimeCoords = shouldHoldAnimePlaybackStart(
    animePlaybackHoldInput,
  );

  const resolvedMediaType = useMemo(
    () =>
      detectMediaType({
        media,
        mediaType,
        pathname:
          typeof window !== "undefined" ? window.location.pathname : undefined,
      }),
    [media, mediaType],
  );

  const completeMedia = useMemo((): ContinueWatchingCompleteMedia | null => {
    if (resolvedMediaType === "movie") {
      return { mediaType: "movie" };
    }
    if (resolvedMediaType !== "tv") {
      return null;
    }
    return tvCompleteMediaFromRecord(media as Record<string, unknown>);
  }, [media, resolvedMediaType]);

  const resolvedAnilistId =
    typeof episodeAnilistId === "number" && episodeAnilistId > 0
      ? episodeAnilistId
      : defaultAnilistId;

  const { applyPlaybackComplete } = usePlaybackCompleteActions({
    contentId: media.id,
    mediaType: resolvedMediaType,
    anilistId: resolvedAnilistId,
    completeMedia,
  });

  const resolvedTmdbTvId = useMemo(() => {
    if (resolvedMediaType !== "tv") {
      return null;
    }

    return (
      resolveTvPlaybackTmdbId(tvShowId, media, tvDetailCatalog) ??
      playbackTmdbTvId
    );
  }, [media, playbackTmdbTvId, resolvedMediaType, tvDetailCatalog, tvShowId]);

  const directTmdbId = useMemo(() => {
    if (resolvedMediaType === "movie") {
      return Number.isInteger(media.id) && media.id > 0 ? media.id : null;
    }

    return resolvedTmdbTvId;
  }, [media.id, resolvedMediaType, resolvedTmdbTvId]);

  const directPlaybackEligible = useMemo(
    () =>
      isDirectPlaybackEligible({
        directScrapeProviderAvailable: flags.directScrapeProviderAvailable,
        mediaType: resolvedMediaType,
        mediaId: media.id,
        isAdultAnime,
        resolvedTmdbTvId,
      }),
    [
      flags.directScrapeProviderAvailable,
      isAdultAnime,
      media.id,
      resolvedMediaType,
      resolvedTmdbTvId,
    ],
  );

  const anilistGenres = useMemo(() => {
    if (episodeAnilistGenres.length > 0) {
      return episodeAnilistGenres;
    }

    return "genres" in media && Array.isArray(media.genres)
      ? media.genres
          .map((genre) => genre.name)
          .filter((name): name is string => Boolean(name))
      : [];
  }, [episodeAnilistGenres, media]);

  const animePlaybackChainContext = useMemo(
    () => ({
      mappingConfidence,
      isAdultAnime,
      anilistGenres,
    }),
    [anilistGenres, isAdultAnime, mappingConfidence],
  );

  const directIsOnlyScrapeProvider = useMemo(() => {
    if (!flags.directScrapeProviderAvailable) {
      return false;
    }

    const base = isAnimeScrapeMode
      ? withManualDirectMenuOption(
          filterProviderOptions(
            buildGroupedAnimePlaybackProviderOptions(
              animePlaybackChainContext,
              animePlaybackProviderOrders,
            ),
          ),
          flags.directScrapeProviderAvailable,
        )
      : filterProviderOptions(SCRAPE_PROVIDER_OPTIONS);

    return base.every((option) => option.providerId === "direct");
  }, [
    animePlaybackChainContext,
    animePlaybackProviderOrders,
    filterProviderOptions,
    flags.directScrapeProviderAvailable,
    isAnimeScrapeMode,
  ]);

  const hasEnabledAnimeScrapeProviders = useMemo(() => {
    if (!isAnimeScrapeMode) {
      return false;
    }
    const grouped = buildGroupedAnimePlaybackProviderOptions(
      animePlaybackChainContext,
      animePlaybackProviderOrders,
    );
    return grouped.some(
      (option) =>
        option.group === "anime" &&
        isAnimeScrapeProviderEnabled(flags, option.providerId),
    );
  }, [
    animePlaybackChainContext,
    animePlaybackProviderOrders,
    flags,
    isAnimeScrapeMode,
  ]);

  const usesDirectPlayback = useMemo(() => {
    if (awaitingAnimeCoords) {
      return false;
    }
    if (!isScrapeMode || !flags.directScrapeProviderAvailable) {
      return false;
    }
    if (!directPlaybackEligible) {
      return false;
    }
    if (movieScrapeOverride !== null) {
      return false;
    }
    if (scrapeProviderPreference === "direct") {
      return true;
    }
    if (
      scrapeProviderPreference !== null &&
      scrapeProviderPreference !== "direct"
    ) {
      return false;
    }
    return directIsOnlyScrapeProvider;
  }, [
    awaitingAnimeCoords,
    directIsOnlyScrapeProvider,
    directPlaybackEligible,
    flags.directScrapeProviderAvailable,
    isScrapeMode,
    movieScrapeOverride,
    scrapeProviderPreference,
  ]);

  const isDirectMode =
    isScrapeMode && flags.directScrapeProviderAvailable && usesDirectPlayback;

  const isAnimeScrapeActive =
    isAnimeScrapeMode && !usesDirectPlayback && hasEnabledAnimeScrapeProviders;

  const directPlayback = useDirectPlayback({
    tmdbId: directTmdbId ?? 0,
    mediaType: resolvedMediaType,
    seasonNumber: seasonNumber || undefined,
    episodeNumber:
      providerEpisodeNumber ?? selectedEpisode?.episode_number ?? undefined,
    enabled: isDirectMode && directTmdbId !== null,
  });

  const directPlaybackRef = useRef(directPlayback);
  directPlaybackRef.current = directPlayback;

  useEffect(() => {
    setMovieScrapeOverride(null);
    setScrapeProviderPreference(null);
    lastScrapeMediaKeyRef.current = null;
  }, [
    media.id,
    resolvedMediaType,
    seasonNumber,
    selectedEpisode?.episode_number,
  ]);

  usesDirectPlaybackRef.current = usesDirectPlayback;
  animeDirectFallbackRef.current = {
    isAnimeScrapeMode,
    directAvailable:
      flags.directScrapeProviderAvailable && directPlaybackEligible,
    usesDirectPlayback,
    mappingConfidence,
  };

  const rawActiveScrape = isAnimeScrapeActive
    ? animePlaybackScrape
    : mediaScrape;

  const episodeSessionKey = [
    resolvedMediaType,
    media.id,
    tvShowId ?? "",
    resolvedTmdbTvId ?? "",
    seasonNumber ?? "",
    selectedEpisode?.episode_number ?? "",
    providerEpisodeNumber ?? "",
    isAnimeEpisode ? "anime" : "",
    episodeAnilistId ?? "",
    relativeEpisodeNumber ?? "",
    selectedServer.id,
    isPlayingVideo ? "active" : "stopped",
    isDirectMode ? "direct" : "scrape",
    isDirectMode ? (directPlayback.activeStream?.url ?? "") : "",
    isDirectMode
      ? ""
      : rawActiveScrape.result
        ? rawActiveScrape.playbackRevision
        : "idle",
  ].join(":");
  const [episodeSession, setEpisodeSession] = useState({
    key: episodeSessionKey,
    generation: 0,
  });
  if (episodeSession.key !== episodeSessionKey) {
    setEpisodeSession({
      key: episodeSessionKey,
      generation: episodeSession.generation + 1,
    });
  }
  const playbackGeneration =
    episodeSession.key === episodeSessionKey
      ? episodeSession.generation
      : episodeSession.generation + 1;
  const playbackGenerationRef = useRef(playbackGeneration);
  playbackGenerationRef.current = playbackGeneration;
  const [startedPlaybackGeneration, setStartedPlaybackGeneration] = useState<
    number | null
  >(null);

  const stopScraping = useCallback(() => {
    mediaScrapeRef.current.stopScraping();
    animePlaybackScrapeRef.current.stopScraping();
    directPlaybackRef.current.reset();
  }, []);

  const playbackTitle = useMemo(
    () =>
      formatPlaybackTitle({
        showTitle: (media.title || media.name || "Now playing") as string,
        mediaType: resolvedMediaType,
        seasonNumber,
        episode: selectedEpisode,
        displaySeasonNumber: animeSeasonNumber,
        displayEpisodeNumber: relativeEpisodeNumber,
      }),
    [
      animeSeasonNumber,
      media.name,
      media.title,
      relativeEpisodeNumber,
      resolvedMediaType,
      seasonNumber,
      selectedEpisode,
    ],
  );

  const buildPlaybackProgressKey =
    useCallback((): PlaybackProgressKey | null => {
      const isTv = resolvedMediaType === "tv";
      const contentId = isTv
        ? tvShowId
          ? normalizeTvContentKey(tvShowId)
          : normalizeTvContentKey(media.id)
        : media.id;

      if (contentId === null || contentId <= 0) {
        return null;
      }

      return {
        mediaType: resolvedMediaType,
        contentId,
        seasonNumber: isTv ? seasonNumber || undefined : undefined,
        episodeNumber: isTv
          ? selectedEpisode?.episode_number || undefined
          : undefined,
        anilistId: isTv ? (episodeAnilistId ?? defaultAnilistId) : null,
      };
    }, [
      defaultAnilistId,
      episodeAnilistId,
      media.id,
      resolvedMediaType,
      seasonNumber,
      selectedEpisode?.episode_number,
      tvShowId,
    ]);

  const buildScrapeInput = useCallback((): ScrapeMediaInput | null => {
    const isTv = resolvedMediaType === "tv";
    const tmdbId =
      isTv && resolvedTmdbTvId ? resolvedTmdbTvId : !isTv ? media.id : null;

    if (!Number.isInteger(tmdbId) || !tmdbId || tmdbId <= 0) {
      return null;
    }

    const episodeNumber =
      providerEpisodeNumber ?? selectedEpisode?.episode_number;
    // Episode selection arrives with the play action; do not start a default-E1 lookup first.
    if (isTv && (!seasonNumber || !episodeNumber)) return null;

    // Movies omit this so the scrape body defaults to English. TV stays
    // untagged-or-English. Anime sub/dub is a separate request.
    return {
      mediaType: resolvedMediaType,
      tmdbId,
      originalAudioLang: media.original_language || undefined,
      seasonNumber: isTv ? seasonNumber || undefined : undefined,
      episodeNumber: isTv
        ? (providerEpisodeNumber ?? selectedEpisode?.episode_number) ||
          undefined
        : undefined,
    };
  }, [
    media.id,
    media.original_language,
    providerEpisodeNumber,
    resolvedMediaType,
    resolvedTmdbTvId,
    seasonNumber,
    selectedEpisode?.episode_number,
    tvShowId,
  ]);

  const buildAnimeScrapeInput = useCallback(() => {
    if (!isAnimeScrapeActive) {
      return null;
    }

    return {
      anilistId: episodeAnilistId!,
      episodeNumber: relativeEpisodeNumber!,
      translationType: playbackAudio,
    };
  }, [
    playbackAudio,
    episodeAnilistId,
    isAnimeScrapeActive,
    relativeEpisodeNumber,
  ]);

  const buildAnimePlaybackInput = useCallback(() => {
    const animeInput = buildAnimeScrapeInput();
    if (!animeInput) {
      return null;
    }

    const chain = {
      mappingConfidence,
      isAdultAnime,
      anilistGenres,
      translationType: playbackAudio,
    };
    const tmdbInput = buildScrapeInput();

    return {
      anime: animeInput,
      tmdb: tmdbInput,
      chain,
    };
  }, [
    anilistGenres,
    buildAnimeScrapeInput,
    buildScrapeInput,
    isAdultAnime,
    mappingConfidence,
    playbackAudio,
  ]);

  const getCurrentMediaKey = useCallback((): string | null => {
    if (isAnimeScrapeActive) {
      const animeInput = buildAnimeScrapeInput();
      return animeInput ? animeScrapeMediaKeyFor(animeInput) : null;
    }

    const input = buildScrapeInput();
    return input ? scrapeMediaKeyFor(input) : null;
  }, [buildAnimeScrapeInput, buildScrapeInput, isAnimeScrapeActive]);

  const getCurrentEpisodeKey = useCallback((): string | null => {
    if (isAnimeScrapeActive) {
      const animeInput = buildAnimeScrapeInput();
      return animeInput ? animeEpisodeKeyFor(animeInput) : null;
    }

    const input = buildScrapeInput();
    return input ? scrapeMediaKeyFor(input) : null;
  }, [buildAnimeScrapeInput, buildScrapeInput, isAnimeScrapeActive]);

  const currentEpisodeKey = getCurrentEpisodeKey();
  const activeScrape = useMemo(() => {
    if (
      rawActiveScrape.episodeKey === null ||
      rawActiveScrape.episodeKey === currentEpisodeKey
    ) {
      return rawActiveScrape;
    }

    return {
      ...rawActiveScrape,
      status: "scraping" as const,
      activeProviderId: null,
      result: null,
      manifest: null,
      error: null,
      items: NO_SCRAPE_ITEMS,
    };
  }, [currentEpisodeKey, rawActiveScrape]);

  useEffect(() => {
    if (
      rawActiveScrape.episodeKey === null ||
      rawActiveScrape.episodeKey === currentEpisodeKey ||
      (!rawActiveScrape.result && !rawActiveScrape.manifest)
    ) {
      return;
    }

    logSourceResolveTelemetry({
      type: "episode_key_masked",
      resolvedEpisodeKey: rawActiveScrape.episodeKey,
      currentEpisodeKey: currentEpisodeKey ?? "",
      providerId: rawActiveScrape.result?.providerId,
    });
  }, [
    currentEpisodeKey,
    rawActiveScrape.episodeKey,
    rawActiveScrape.manifest,
    rawActiveScrape.result,
    rawActiveScrape.result?.providerId,
  ]);

  const startScrapingForCurrentMedia = useCallback(
    (refreshStale = false) => {
      if (!isScrapeServer(selectedServer)) {
        return;
      }

      if (awaitingAnimeCoords) {
        return;
      }

      if (isDirectMode) {
        const input = buildScrapeInput();
        const mediaKey = input ? scrapeMediaKeyFor(input) : String(media.id);
        const sessionKey = scrapeSessionKeyFor("direct", mediaKey);
        if (
          lastScrapeMediaKeyRef.current === sessionKey &&
          directPlaybackRef.current.status !== "idle"
        ) {
          return;
        }

        animePlaybackScrapeRef.current.stopScraping();
        mediaScrapeRef.current.stopScraping();
        lastScrapeMediaKeyRef.current = sessionKey;
        void directPlaybackRef.current.loadStreams();
        return;
      }

      if (isAnimeScrapeActive) {
        const playbackInput = buildAnimePlaybackInput();
        if (!playbackInput) {
          return;
        }

        const mediaKey = animeScrapeMediaKeyFor(playbackInput.anime);
        const sessionKey = scrapeSessionKeyFor("anime", mediaKey);
        if (
          lastScrapeMediaKeyRef.current === sessionKey &&
          animePlaybackScrapeRef.current.status !== "idle"
        ) {
          return;
        }

        mediaScrapeRef.current.stopScraping();
        directPlaybackRef.current.reset();

        lastScrapeMediaKeyRef.current = sessionKey;
        animePlaybackScrapeRef.current.startScraping(playbackInput);
        return;
      }

      if (!shouldAllowTmdbOnlyScrape(animePlaybackHoldInput)) {
        return;
      }

      const input = buildScrapeInput();
      if (!input) {
        return;
      }

      const mediaKey = scrapeMediaKeyFor(input);
      const sessionKey = scrapeSessionKeyFor("tmdb", mediaKey);
      if (
        lastScrapeMediaKeyRef.current === sessionKey &&
        mediaScrapeRef.current.status !== "idle"
      ) {
        if (refreshStale && mediaScrapeRef.current.isDiscoveryStale()) {
          mediaScrapeRef.current.retryAllScraping(input);
        }
        return;
      }

      lastScrapeMediaKeyRef.current = sessionKey;
      animePlaybackScrapeRef.current.stopScraping();
      directPlaybackRef.current.reset();
      mediaScrapeRef.current.startScraping(input);
    },
    [
      animePlaybackHoldInput,
      awaitingAnimeCoords,
      buildAnimePlaybackInput,
      buildScrapeInput,
      isAnimeScrapeActive,
      isDirectMode,
      media.id,
      selectedServer,
    ],
  );

  useEffect(() => {
    if (!isAnimeScrapeActive) {
      animePlaybackScrapeRef.current.stopScraping();
    }
  }, [isAnimeScrapeActive]);

  const stopScrapingPlayback = useCallback(() => {
    lastScrapeMediaKeyRef.current = null;
    if (isDirectMode && directPlayback.status !== "idle") {
      directPlaybackRef.current.reset();
      return;
    }
    if (activeScrape.status !== "idle") {
      stopScraping();
    }
  }, [activeScrape.status, directPlayback.status, isDirectMode, stopScraping]);

  // Resolve the displayed movie/episode before Play. The session key above
  // makes Play reuse this run, including its progress and cached winner.
  useEffect(() => {
    if (
      flagsReady &&
      !flags.maintenanceMode &&
      !isAnimeScrapeActive &&
      !isDirectMode
    ) {
      startScrapingForCurrentMedia();
    }
  }, [
    flagsReady,
    flags.maintenanceMode,
    isAnimeScrapeActive,
    isDirectMode,
    startScrapingForCurrentMedia,
  ]);

  const onPlaybackStart = useCallback(() => {
    scrapeFallbackHandledRef.current = null;
    if (isScrapeServer(selectedServer)) {
      prefetchDirectPlaybackPlayer();
      const engine = flags.experienceDefaults.playerEngine;
      if (engine === "movi") prefetchMoviScrapePlayer();
    }
    startScrapingForCurrentMedia(true);
  }, [flags.experienceDefaults, selectedServer, startScrapingForCurrentMedia]);

  const onPlaybackStop = useCallback(() => {
    scrapeFallbackHandledRef.current = null;
    stopScrapingPlayback();
  }, [stopScrapingPlayback]);

  const scrapeContextKey = getCurrentMediaKey() ?? "";

  scrapeFallbackContextRef.current = {
    isPlayingVideo,
    isDirectMode,
    selectedServer,
    getCurrentMediaKey,
  };

  useEffect(() => {
    if (!isPlayingVideo) {
      return;
    }

    if (isScrapeMode) {
      startScrapingForCurrentMedia();
      return;
    }

    stopScrapingPlayback();
  }, [
    animeCoordsStatus,
    isPlayingVideo,
    isScrapeMode,
    movieScrapeOverride,
    scrapeContextKey,
    scrapeProviderPreference,
    selectedServer.id,
    startScrapingForCurrentMedia,
    stopScrapingPlayback,
    usesDirectPlayback,
  ]);

  const [prefetchIntentGeneration, setPrefetchIntentGeneration] = useState<
    number | null
  >(null);
  // Prepare the displayed title without requiring a hover (including touch devices).
  useEffect(() => {
    if (!flagsReady || flags.maintenanceMode || isPlayingVideo || !isScrapeMode)
      return;
    const prepare = () => {
      if (!canPrefetchPlayback()) return;
      setPrefetchIntentGeneration(playbackGeneration);
      prefetchDirectPlaybackPlayer();
      if (flags.experienceDefaults.playerEngine === "movi")
        prefetchMoviScrapePlayer();
    };
    const timer = setTimeout(prepare, 250);
    document.addEventListener("visibilitychange", prepare);
    window.addEventListener("online", prepare);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", prepare);
      window.removeEventListener("online", prepare);
    };
  }, [
    flagsReady,
    flags.maintenanceMode,
    flags.experienceDefaults.playerEngine,
    isScrapeMode,
    isPlayingVideo,
    playbackGeneration,
  ]);

  useEffect(() => {
    const onIntent = () => setPrefetchIntentGeneration(playbackGeneration);
    window.addEventListener(PLAYBACK_PREFETCH_INTENT_EVENT, onIntent);
    return () =>
      window.removeEventListener(PLAYBACK_PREFETCH_INTENT_EVENT, onIntent);
  }, [playbackGeneration]);

  useEffect(() => {
    if (
      !isDirectMode ||
      directTmdbId === null ||
      isPlayingVideo ||
      prefetchIntentGeneration !== playbackGeneration ||
      !canPrefetchPlayback()
    )
      return;
    const episode =
      providerEpisodeNumber ?? selectedEpisode?.episode_number ?? 0;
    return prefetchDirectStreamDiscovery(
      resolvedMediaType === "tv"
        ? {
            mediaType: "tv",
            tmdbId: directTmdbId,
            season: seasonNumber ?? 0,
            episode,
          }
        : { mediaType: "movie", tmdbId: directTmdbId },
    );
  }, [
    directTmdbId,
    isDirectMode,
    isPlayingVideo,
    prefetchIntentGeneration,
    playbackGeneration,
    providerEpisodeNumber,
    resolvedMediaType,
    seasonNumber,
    selectedEpisode?.episode_number,
  ]);

  const prefetchPlan = useMemo((): SourcePrefetchStep[] => {
    if (
      !isScrapeMode ||
      isDirectMode ||
      awaitingAnimeCoords ||
      !flagsReady ||
      flags.maintenanceMode
    ) {
      return [];
    }

    const adjacentPhase =
      isPlayingVideo && startedPlaybackGeneration === playbackGeneration;
    const currentIntent =
      !isPlayingVideo && prefetchIntentGeneration === playbackGeneration;
    if (!adjacentPhase && !currentIntent) {
      return [];
    }

    const adjacentTargets = adjacentPhase
      ? resolveAdjacentEpisodeTargets({
          seasonEpisodes,
          episodeNumber: selectedEpisode?.episode_number,
          relativeEpisodeNumber: isAnimeScrapeActive
            ? relativeEpisodeNumber
            : null,
          animeSegmentStart,
          animeSegmentEnd,
        })
          .filter(
            (target) =>
              target.episodeNumber > (selectedEpisode?.episode_number ?? 0),
          )
          .slice(0, 1)
      : [];

    if (isAnimeScrapeActive) {
      const base = buildAnimePlaybackInput();
      if (!base) {
        return [];
      }
      const inputs = adjacentPhase
        ? adjacentTargets.flatMap((target) =>
            target.relativeEpisodeNumber === null
              ? []
              : [
                  {
                    ...base,
                    anime: {
                      ...base.anime,
                      episodeNumber: target.relativeEpisodeNumber,
                    },
                    tmdb: base.tmdb
                      ? {
                          ...base.tmdb,
                          episodeNumber: target.providerEpisodeNumber,
                        }
                      : null,
                  },
                ],
          )
        : [base];
      return inputs.map((input) => ({
        key: `anime|${animeScrapeMediaKeyFor(input.anime)}`,
        start: () => animePlaybackScrapeRef.current.prefetch(input),
        warmMedia: currentIntent,
      }));
    }

    if (!shouldAllowTmdbOnlyScrape(animePlaybackHoldInput)) {
      return [];
    }
    const base = buildScrapeInput();
    if (!base) {
      return [];
    }
    const inputs = adjacentPhase
      ? adjacentTargets.map((target) => ({
          ...base,
          episodeNumber: target.providerEpisodeNumber,
        }))
      : [base];
    return inputs.map((input) => ({
      key: `tmdb|${scrapeMediaKeyFor(input)}`,
      start: () => mediaScrapeRef.current.prefetch(input),
      warmMedia: currentIntent,
    }));
  }, [
    animePlaybackHoldInput,
    animeSegmentEnd,
    animeSegmentStart,
    awaitingAnimeCoords,
    buildAnimePlaybackInput,
    buildScrapeInput,
    flags.maintenanceMode,
    flagsReady,
    isAnimeScrapeActive,
    isDirectMode,
    isPlayingVideo,
    isScrapeMode,
    playbackGeneration,
    prefetchIntentGeneration,
    relativeEpisodeNumber,
    seasonEpisodes,
    selectedEpisode?.episode_number,
    startedPlaybackGeneration,
  ]);
  useEffect(() => {
    if (!isPlayingVideo) {
      setStartedPlaybackGeneration(null);
    }
  }, [isPlayingVideo]);

  const prefetchPlanRef = useRef(prefetchPlan);
  prefetchPlanRef.current = prefetchPlan;
  const prefetchPlanKey = prefetchPlan.map((step) => step.key).join("||");

  useEffect(() => {
    const steps = prefetchPlanRef.current;
    if (steps.length === 0 || !canPrefetchPlayback()) {
      return;
    }

    let cancelled = false;
    let activeHandle: PlaybackPrefetchHandle | null = null;
    let cancelWarm: (() => void) | undefined;
    const runSteps = async () => {
      if (!(await probeCapSession()) || cancelled) {
        return;
      }
      for (const step of steps) {
        if (cancelled || !canPrefetchPlayback()) return;
        activeHandle = step.start();
        const payload = await activeHandle.done;
        if (payload && step.warmMedia && !cancelled && canPrefetchPlayback()) {
          cancelWarm = warmScrapePlaybackStart(
            payload.playUrl,
            payload.streamKind,
          );
        }
      }
    };
    const timeoutId = setTimeout(() => {
      cancelled = true;
      activeHandle?.cancel();
      cancelWarm?.();
    }, 15_000);
    const pausePrefetch = () => {
      if (!canPrefetchPlayback()) {
        cancelled = true;
        activeHandle?.cancel();
        cancelWarm?.();
      }
    };
    document.addEventListener("visibilitychange", pausePrefetch);
    window.addEventListener("offline", pausePrefetch);
    void runSteps()
      .catch(() => undefined)
      .finally(() => clearTimeout(timeoutId));

    return () => {
      cancelled = true;
      activeHandle?.cancel();
      cancelWarm?.();
      clearTimeout(timeoutId);
      document.removeEventListener("visibilitychange", pausePrefetch);
      window.removeEventListener("offline", pausePrefetch);
    };
  }, [prefetchPlanKey]);

  const serverAvailabilityInput =
    useMemo((): ServerAvailabilityInput | null => {
      const isTv = resolvedMediaType === "tv";
      const tmdbId = isTv
        ? (resolvedTmdbTvId ??
          (tvShowId
            ? normalizeTvContentKey(tvShowId)
            : normalizeTvContentKey(media.id)))
        : media.id;

      if (tmdbId === null || tmdbId <= 0) {
        return null;
      }

      return {
        tmdbId,
        mediaType: isTv ? "tv" : "movie",
        seasonNumber: seasonNumber || undefined,
        episodeNumber: providerEpisodeNumber ?? selectedEpisode?.episode_number,
        anilistId: isAnimeEpisode ? episodeAnilistId || undefined : undefined,
        animeEpisodeNumber: isAnimeEpisode
          ? relativeEpisodeNumber || undefined
          : undefined,
        animePreference: playbackAudio,
        isAdultAnime: isAnimeEpisode && isAdultAnime,
      };
    }, [
      playbackAudio,
      episodeAnilistId,
      isAnimeEpisode,
      media.id,
      providerEpisodeNumber,
      relativeEpisodeNumber,
      resolvedTmdbTvId,
      seasonNumber,
      selectedEpisode?.episode_number,
      tvShowId,
      isAdultAnime,
    ]);

  useServerAvailabilityQuery(serverAvailabilityInput);

  const resolveActiveScrapeProviderOrder =
    useCallback((): readonly string[] => {
      return filterProviderOrder(
        isAnimeScrapeActive
          ? filterAnimePlaybackProvidersForInput(
              buildAnimePlaybackProviderOrder(
                {
                  ...animePlaybackChainContext,
                  translationType: playbackAudio,
                },
                animePlaybackProviderOrders,
              ),
              Boolean(buildScrapeInput()),
            )
          : ([...tmdbScrapeProviderOrder] as ScrapeProviderId[]),
      );
    }, [
      animePlaybackChainContext,
      animePlaybackProviderOrders,
      buildScrapeInput,
      filterProviderOrder,
      isAnimeScrapeActive,
      playbackAudio,
      tmdbScrapeProviderOrder,
    ]);

  const resolveNextScrapeProviderId = useCallback((): string | null => {
    if (
      !isScrapeMode ||
      activeScrape.status !== "playing" ||
      !activeScrape.result?.providerId
    ) {
      return null;
    }

    const providerOrder = resolveActiveScrapeProviderOrder();
    return resolveNextProviderId(providerOrder, activeScrape.result.providerId);
  }, [
    activeScrape.result?.providerId,
    activeScrape.status,
    isScrapeMode,
    resolveActiveScrapeProviderOrder,
  ]);

  const recoverScrapedPlaybackFailure = useCallback(() => {
    if (isAnimeScrapeActive) {
      const input = buildAnimePlaybackInput();
      if (input) animePlaybackScrapeRef.current.recoverPlaybackFailure(input);
      return;
    }
    const input = buildScrapeInput();
    if (input) mediaScrapeRef.current.recoverPlaybackFailure(input);
  }, [buildAnimePlaybackInput, buildScrapeInput, isAnimeScrapeActive]);

  const handleScrapedPlaybackError = useCallback(
    (generation: number, _started: boolean) => {
      if (
        generation !== playbackGenerationRef.current ||
        !isPlayingVideo ||
        !isScrapeServer(useServerStore.getState().selectedServer)
      ) {
        return;
      }
      flushPlaybackProgress();
      recoverScrapedPlaybackFailure();
    },
    [isPlayingVideo, recoverScrapedPlaybackFailure],
  );

  const failoverToNextSource = useCallback(() => {
    flushPlaybackProgress();

    if (isDirectMode) {
      directPlaybackRef.current.tryNextStream();
      return;
    }

    const nextProviderId = resolveNextScrapeProviderId();
    if (!nextProviderId) {
      const message = "No playable source found.";
      if (isAnimeScrapeActive) {
        animePlaybackScrapeRef.current.reportPlaybackFailure(message);
        return;
      }
      mediaScrapeRef.current.reportPlaybackFailure(message);
      return;
    }

    if (isAnimeScrapeActive) {
      const playbackInput = buildAnimePlaybackInput();
      if (!playbackInput) {
        return;
      }

      animePlaybackScrapeRef.current.switchToProvider(
        playbackInput,
        nextProviderId as AnimePlaybackScrapeProviderId,
      );
      return;
    }

    const input = buildScrapeInput();
    if (!input) {
      return;
    }

    mediaScrapeRef.current.switchToProvider(
      input,
      nextProviderId as ScrapeProviderId,
    );
  }, [
    buildAnimePlaybackInput,
    buildScrapeInput,
    isAnimeScrapeActive,
    isDirectMode,
    resolveNextScrapeProviderId,
  ]);

  const handleScrapedPlaybackStallFailover = useCallback(
    (generation: number) => {
      if (generation !== playbackGenerationRef.current) {
        return;
      }
      if (
        !isPlayingVideo ||
        !isScrapeServer(useServerStore.getState().selectedServer)
      ) {
        return;
      }
      flushPlaybackProgress();
      if (isDirectMode) {
        directPlaybackRef.current.tryNextStream();
        return;
      }
      recoverScrapedPlaybackFailure();
    },
    [isDirectMode, isPlayingVideo, recoverScrapedPlaybackFailure],
  );

  const handleDirectPlaybackExhausted = useCallback((generation: number) => {
    if (generation !== playbackGenerationRef.current) {
      return;
    }
    directPlaybackRef.current.handlePlaybackExhausted();
  }, []);

  const handleMediaReadyChange = useCallback(
    (generation: number, ready: boolean) => {
      if (generation !== playbackGenerationRef.current) {
        return;
      }
      setStartedPlaybackGeneration(ready ? generation : null);
    },
    [],
  );

  const directPlaybackScrapeItems = useMemo(() => {
    if (!isDirectMode) {
      return null;
    }

    const playbackReady = startedPlaybackGeneration === playbackGeneration;
    const itemStatus =
      directPlayback.status === "loading" ||
      (directPlayback.status === "playing" && !playbackReady)
        ? ("pending" as const)
        : directPlayback.status === "playing"
          ? ("success" as const)
          : directPlayback.status === "error"
            ? ("failure" as const)
            : ("waiting" as const);

    return [
      {
        providerId: "direct",
        name: "Direct",
        status: itemStatus,
        error: directPlayback.error ?? undefined,
      },
    ];
  }, [
    directPlayback.error,
    directPlayback.status,
    isDirectMode,
    playbackGeneration,
    startedPlaybackGeneration,
  ]);

  const sourceOverlayItems = useMemo(
    () =>
      buildSourceOverlayItems({
        scrapeItems: directPlaybackScrapeItems ?? activeScrape.items,
        embedServers: embedAllowed
          ? orderVideoServersByMenu(flags).filter((server) =>
              isEmbedProviderEnabled(flags, server.id),
            )
          : [],
        availableServerIds,
        unavailableServerIds,
      }),
    [
      activeScrape.items,
      availableServerIds,
      directPlaybackScrapeItems,
      embedAllowed,
      flags,
      unavailableServerIds,
    ],
  );

  const handleSelectEmbedServer = useCallback(
    (serverId: string) => {
      if (!embedAllowed) {
        return;
      }

      const server = videoServers.find(
        (entry) =>
          entry.id === serverId &&
          isEmbedProviderEnabled(flags, entry.id) &&
          !unavailableServerIds.includes(entry.id) &&
          !useServerStore
            .getState()
            .serverOverrides.some(
              (override) =>
                override.serverId === entry.id && !override.isAvailable,
            ),
      );
      if (!server) {
        return;
      }

      scrapeFallbackHandledRef.current = null;
      stopScraping();
      useAppSettingsStore.getState().setNoAdsMode(false);
      setSelectedServer(server, { userInitiated: true });
    },
    [
      embedAllowed,
      flags,
      unavailableServerIds,
      setSelectedServer,
      stopScraping,
    ],
  );

  const handleSelectScrapeProvider = useCallback(
    (providerId: string) => {
      if (providerId === "direct" && flags.directScrapeProviderAvailable) {
        if (!directPlaybackEligible || directTmdbId === null) {
          return;
        }

        if (
          isDirectMode &&
          (directPlayback.status === "playing" ||
            directPlayback.status === "loading")
        ) {
          return;
        }

        setMovieScrapeOverride(null);
        setScrapeProviderPreference("direct");
        animePlaybackScrapeRef.current.stopScraping();
        mediaScrapeRef.current.stopScraping();
        const input = buildScrapeInput();
        lastScrapeMediaKeyRef.current = scrapeSessionKeyFor(
          "direct",
          input ? scrapeMediaKeyFor(input) : String(directTmdbId),
        );
        void directPlaybackRef.current.loadStreams();
        return;
      }

      if (!isAnimeScrapeActive && flags.directScrapeProviderAvailable) {
        setMovieScrapeOverride(providerId as ScrapeProviderId);
        setScrapeProviderPreference(providerId);
        directPlaybackRef.current.reset();

        const input = buildScrapeInput();
        if (!input) {
          return;
        }

        lastScrapeMediaKeyRef.current = scrapeSessionKeyFor(
          "tmdb",
          scrapeMediaKeyFor(input),
        );
        mediaScrapeRef.current.switchToProvider(
          input,
          providerId as ScrapeProviderId,
        );
        return;
      }

      const scrape = isAnimeScrapeActive
        ? animePlaybackScrapeRef.current
        : mediaScrapeRef.current;

      if (
        scrape.status === "playing" &&
        scrape.result?.providerId === providerId
      ) {
        return;
      }

      if (isAnimeScrapeActive) {
        const playbackInput = buildAnimePlaybackInput();
        if (!playbackInput) {
          return;
        }

        lastScrapeMediaKeyRef.current = scrapeSessionKeyFor(
          "anime",
          animeScrapeMediaKeyFor(playbackInput.anime),
        );
        animePlaybackScrapeRef.current.switchToProvider(
          playbackInput,
          providerId as AnimePlaybackScrapeProviderId,
        );
        return;
      }

      const input = buildScrapeInput();
      if (!input) {
        return;
      }

      lastScrapeMediaKeyRef.current = scrapeSessionKeyFor(
        "tmdb",
        scrapeMediaKeyFor(input),
      );
      mediaScrapeRef.current.switchToProvider(
        input,
        providerId as ScrapeProviderId,
      );
    },
    [
      buildAnimePlaybackInput,
      buildScrapeInput,
      directPlaybackEligible,
      directPlayback.status,
      directTmdbId,
      flags.directScrapeProviderAvailable,
      getCurrentEpisodeKey,
      isAnimeScrapeActive,
      isAnimeScrapeMode,
      isDirectMode,
      resolvedMediaType,
    ],
  );

  const scrapeProviderOptions = useMemo(() => {
    if (!isAnimeScrapeMode) {
      return excludeDirectScrapeProvider(
        filterProviderOptions(SCRAPE_PROVIDER_OPTIONS),
        directPlaybackEligible,
      );
    }

    return excludeDirectScrapeProvider(
      withManualDirectMenuOption(
        filterProviderOptions(
          buildGroupedAnimePlaybackProviderOptions(
            animePlaybackChainContext,
            animePlaybackProviderOrders,
          ),
        ),
        flags.directScrapeProviderAvailable && directPlaybackEligible,
      ),
      directPlaybackEligible,
    );
  }, [
    animePlaybackChainContext,
    animePlaybackProviderOrders,
    directPlaybackEligible,
    filterProviderOptions,
    flags.directScrapeProviderAvailable,
    isAnimeScrapeMode,
  ]);

  const directPlaybackScrapeStatus =
    directPlayback.status === "loading"
      ? ("scraping" as const)
      : directPlayback.status === "playing"
        ? startedPlaybackGeneration === playbackGeneration
          ? ("playing" as const)
          : ("scraping" as const)
        : directPlayback.status === "error"
          ? ("error" as const)
          : ("idle" as const);

  const playbackIsReady = startedPlaybackGeneration === playbackGeneration;
  const proxyFailureRef = useRef<{
    mediaKey: string;
    items: ScrapeItem[];
  } | null>(null);
  const liveProxyStatus = isDirectMode
    ? directPlaybackScrapeStatus
    : activeScrape.status;
  const liveProxyItems = isDirectMode
    ? (directPlaybackScrapeItems ?? [])
    : activeScrape.items;
  if (proxyFailureRef.current?.mediaKey !== scrapeContextKey) {
    proxyFailureRef.current = null;
  }
  if (isScrapeMode && liveProxyStatus === "error") {
    proxyFailureRef.current = {
      mediaKey: scrapeContextKey,
      items: liveProxyItems,
    };
  } else if (
    isScrapeMode &&
    (liveProxyStatus === "scraping" ||
      liveProxyStatus === "playing" ||
      liveProxyStatus === "idle")
  ) {
    proxyFailureRef.current = null;
  }
  const rememberedProxyFailure =
    !isScrapeMode && proxyFailureRef.current?.mediaKey === scrapeContextKey
      ? proxyFailureRef.current
      : null;
  const canFindNextDirectStream =
    isDirectMode && directPlayback.status === "playing";

  const canFindNextSource =
    canFindNextDirectStream || resolveNextScrapeProviderId() !== null;

  const scrapeChrome = useMemo((): HeroScrapeChrome => {
    if (isDirectMode) {
      return {
        scrapeStatus: directPlaybackScrapeStatus,
        activeProviderId:
          directPlayback.status === "loading" ? "direct" : "direct",
        activeProviderName:
          directPlayback.status === "loading" ? "Direct" : "Direct",
        scrapeItems: [
          ...(directPlaybackScrapeItems ?? []),
          ...(isAnimeScrapeMode
            ? animePlaybackScrape.items
            : mediaScrape.items
          ).filter((item) => item.providerId !== "direct"),
        ],
        scrapeProviders: scrapeProviderOptions,
        onSelectScrapeProvider: handleSelectScrapeProvider,
        onFindNextSource: canFindNextDirectStream ? failoverToNextSource : null,
        canFindNextSource: canFindNextDirectStream,
        findNextSourceLabel: "Try different stream",
      };
    }

    const inFlightProviderId =
      activeScrape.status === "scraping" ? activeScrape.activeProviderId : null;
    const inFlightProviderName = inFlightProviderId
      ? (activeScrape.items.find(
          (item) => item.providerId === inFlightProviderId,
        )?.name ?? null)
      : null;

    return {
      scrapeStatus: rememberedProxyFailure
        ? "error"
        : activeScrape.status === "playing" && !playbackIsReady
          ? "scraping"
          : activeScrape.status,
      activeProviderId:
        inFlightProviderId ??
        (isScrapeMode
          ? (activeScrape.result?.providerId ?? activeScrape.activeProviderId)
          : activeScrape.activeProviderId),
      activeProviderName:
        inFlightProviderName ??
        (isScrapeMode ? (activeScrape.result?.providerName ?? null) : null),
      scrapeItems: rememberedProxyFailure
        ? rememberedProxyFailure.items
        : isScrapeMode
          ? activeScrape.items
          : [],
      scrapeProviders: scrapeProviderOptions,
      onSelectScrapeProvider: handleSelectScrapeProvider,
      onFindNextSource: canFindNextSource ? failoverToNextSource : null,
      canFindNextSource,
    };
  }, [
    activeScrape.activeProviderId,
    activeScrape.items,
    activeScrape.result?.providerId,
    activeScrape.result?.providerName,
    activeScrape.status,
    animePlaybackScrape.items,
    canFindNextSource,
    directPlayback.status,
    directPlaybackScrapeItems,
    directPlaybackScrapeStatus,
    canFindNextDirectStream,
    failoverToNextSource,
    handleSelectScrapeProvider,
    isAnimeScrapeMode,
    isDirectMode,
    isScrapeMode,
    mediaScrape.items,
    playbackIsReady,
    rememberedProxyFailure,
    scrapeProviderOptions,
  ]);

  const handleRetryAllScraping = useCallback(() => {
    scrapeFallbackHandledRef.current = null;
    lastScrapeMediaKeyRef.current = null;

    if (isDirectMode) {
      directPlaybackRef.current.retryAll();
      return;
    }

    if (isAnimeScrapeActive) {
      const playbackInput = buildAnimePlaybackInput();
      if (!playbackInput) {
        return;
      }

      animePlaybackScrapeRef.current.retryAllScraping(playbackInput);
      return;
    }

    const input = buildScrapeInput();
    if (!input) {
      return;
    }

    mediaScrapeRef.current.retryAllScraping(input);
  }, [
    buildAnimePlaybackInput,
    buildScrapeInput,
    isAnimeScrapeActive,
    isDirectMode,
    playbackIsReady,
  ]);

  const effectiveActiveScrape = useMemo(() => {
    if (!isDirectMode) {
      return activeScrape;
    }

    return {
      ...activeScrape,
      status: directPlaybackScrapeStatus,
      error: directPlayback.error,
      activeProviderId:
        directPlayback.status === "idle" ? null : ("direct" as const),
      result: null,
      manifest: directPlayback.activeStream
        ? toPlayableManifestFromDirect(
            directPlayback.activeStream,
            directPlayback.rankedStreams,
          )
        : null,
      items: directPlaybackScrapeItems ?? [],
    };
  }, [
    activeScrape,
    directPlayback.error,
    directPlayback.status,
    directPlaybackScrapeItems,
    directPlaybackScrapeStatus,
    isDirectMode,
  ]);

  const handleScrapePlaybackEnded = useCallback(
    async (generation: number) => {
      if (
        resolvedMediaType !== "tv" ||
        generation !== playbackGenerationRef.current
      ) {
        return false;
      }

      const progressKey = buildPlaybackProgressKey();
      if (
        progressKey &&
        progressKey.seasonNumber != null &&
        progressKey.episodeNumber != null
      ) {
        await postWatchProgressIfSignedIn({
          contentId: progressKey.contentId,
          mediaType: "tv",
          seasonNumber: progressKey.seasonNumber,
          episodeNumber: progressKey.episodeNumber,
          ...(progressKey.anilistId
            ? {
                contentCatalog: "anime" as const,
                anilistId: progressKey.anilistId,
              }
            : {}),
          episodeCompleted: true,
        }).catch((error) => {
          console.error("Failed to mark episode complete on watchlist", error);
        });
      }

      if (generation !== playbackGenerationRef.current) {
        return false;
      }

      const advanced = await advanceToNextEpisode();
      if (advanced) {
        const nextKey = buildPlaybackProgressKey();
        if (
          nextKey &&
          nextKey.seasonNumber != null &&
          nextKey.episodeNumber != null
        ) {
          void postWatchProgressIfSignedIn({
            contentId: nextKey.contentId,
            mediaType: "tv",
            seasonNumber: nextKey.seasonNumber,
            episodeNumber: nextKey.episodeNumber,
            ...(nextKey.anilistId
              ? {
                  contentCatalog: "anime" as const,
                  anilistId: nextKey.anilistId,
                }
              : {}),
          }).catch((error) => {
            console.error("Failed to update continue-watching episode", error);
          });
        }
      }
      if (advanced) {
        lastScrapeMediaKeyRef.current = null;
      } else {
        await applyPlaybackComplete();
      }
      return advanced;
    },
    [
      advanceToNextEpisode,
      applyPlaybackComplete,
      buildPlaybackProgressKey,
      resolvedMediaType,
    ],
  );

  return {
    selectedServer,
    resolvedMediaType,
    playbackTitle,
    buildPlaybackProgressKey,
    isAnimeScrapeActive,
    isDirectMode,
    awaitingAnimeCoords,
    activeScrape: effectiveActiveScrape,
    directPlayback,
    sourceOverlayItems,
    scrapeChrome,
    onPlaybackStart,
    onPlaybackStop,
    handleSelectEmbedServer,
    handleSelectScrapeProvider,
    handleScrapedPlaybackError,
    handleScrapedPlaybackStallFailover,
    handleDirectPlaybackExhausted,
    handleMediaReadyChange,
    handleRetryAllScraping,
    handleScrapePlaybackEnded,
    playbackGeneration,
  };
}
