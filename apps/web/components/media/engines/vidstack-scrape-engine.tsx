"use client";

import {
  getTimeRangesEnd,
  isDASHProvider,
  isHLSProvider,
  isVideoProvider,
  MediaAnnouncer,
  MediaPlayer,
  MediaProvider,
  Poster,
  Track,
  type MediaErrorDetail,
  type MediaProviderAdapter,
  type MediaPlayerInstance,
} from "@vidstack/react";
import Hls, { type ErrorData } from "hls.js";
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { AmbientGlowLayer } from "@/components/media/ambient-glow-layer";
import { PlayerSurface } from "@/components/media/player-surface";
import { VidstackIntroDbSegmentControl } from "@/components/media/controls/introdb-segment-control";
import { shouldShowScrapeAudioVariantMenu } from "@/components/media/controls/scrape-audio-variant-menu";
import type { VidstackHlsAudioMenu } from "@/components/media/controls/session-playback-settings-menu";
import { useSubtitleOffsetKeyboardShortcuts } from "@/components/media/controls/scrape-subtitle-offset-controls";
import { ScrapeVideoLayout } from "@/components/media/scrape-video-layout";
import { useClosestEnglishSubtitle } from "@/hooks/use-closest-english-subtitle";
import { useIntroDbSegments } from "@/hooks/use-introdb-segments";
import { useDedupeVidstackTextTracks } from "@/hooks/use-dedupe-vidstack-text-tracks";
import { usePlaybackProgress } from "@/hooks/use-playback-progress";
import { usePlaybackTrackPreferences } from "@/hooks/use-playback-track-preferences";
import { useSubtitleAppearance } from "@/hooks/use-subtitle-appearance";
import { useVidstackSubtitleOffset } from "@/hooks/use-vidstack-subtitle-offset";
import {
  buildIntroDbChapterGradient,
  buildIntroDbChaptersVtt,
} from "@/lib/playback/introdb";
import {
  progressStorageKey,
  type PlaybackProgressKey,
} from "@/lib/playback/progress-storage";
import {
  readLivePlayhead,
  rememberLivePlayhead,
  sourceSwitchStartPosition,
} from "@/lib/playback/source-switch-resume";
import { trackMatchesLanguage } from "@/lib/playback/track-matching";
import {
  trackPreferenceStorageKey,
  updateTrackPreferences,
} from "@/lib/playback/track-preferences-storage";
import { pickScrapeQualityIndexForPreference } from "@/lib/playback/playback-preferences";
import { useAppSettingsStore } from "@/lib/stores/app-settings-store";
import {
  initialScrapeAudioLang,
  resolveScrapeAudioVariantUrl,
} from "@/lib/scrape/audio-versions";
import { mergeScrapeHlsClientAuthConfig } from "@/lib/api/scrape-hls-client-auth";
import {
  configureScrapeHlsInstance,
  preferBingrEnglishAudio,
  scrapePlaybackPrefersEnglishAudio,
  isScrapeHlsMidstream,
  shouldFailoverScrapeHlsFatal,
} from "@/lib/scrape/hls-quality";
import { installScrapeDashRuntimeGuards } from "@/lib/scrape/dash-quality";
import { configureVidstackDashProvider } from "@/lib/scrape/dash-vod-config";
import { createInbandAudioLoaders } from "@/lib/scrape/hls-inband-loaders";
import { buildScrapeVodHlsConfig } from "@/lib/scrape/hls-vod-config";
import { resolveActiveSubtitles } from "@/lib/scrape/linked-config";
import {
  buildScrapeQualityPlayOptions,
  buildScrapeSubtitleTracks,
  isAbrOnlyQualityFailover,
} from "@/lib/scrape/player-sources";
import {
  buildScrapePlayUrl,
  extractScrapePlaybackRefreshFromPlayUrl,
  isScrapePlayProxyUrl,
  relativeScrapePlayUrl,
} from "@/lib/scrape/playback";
import {
  buildScrapeMediaPlayerSrc,
  type ScrapeStreamKind,
} from "@/lib/scrape/stream-kind";
import { isVidnestClientOnlyCdn } from "@/lib/scrape/vidnest-shared";
import type {
  ScrapeAudioVersion,
  ScrapeQuality,
  ScrapeSubtitle,
} from "@/lib/scrape/types";
import {
  createMediaReadyHandler,
  hasVideoPlaybackData,
  requestVideoPlay,
} from "@/lib/playback/media-ready";
import { useVisibleStartupTimeout } from "@/lib/playback/use-visible-startup-timeout";
import {
  decidePlaybackAutoStart,
  restartPlaybackAfterHidden,
  transcodeHlsPlayerConfig,
  vidstackScrapeStartTimeoutMs,
} from "@/lib/playback/playbackStart";
import {
  useResumePlayback,
  useVidstackResumeClock,
  type ResumeSyncResult,
} from "@/lib/playback/use-resume-playback";
import { toStreamOriginUrl } from "@/lib/stream-origin";
import { cn } from "@/lib/utils";

import type { PlayableManifest } from "@tvtvme/playback";

import "../scrape-hls-player.css";

const SCRAPE_SESSION_KEEPALIVE_MS = 15_000;

type VidstackScrapeEngineProps = {
  manifest: PlayableManifest;
  title: string;
  poster?: string | null;
  progressKey: PlaybackProgressKey;
  imdbId?: string | null;
  isTv?: boolean;
  className?: string;
  autoPlay?: boolean;
  onFatalError?: () => void;
  onMediaReady?: (ready: boolean) => void;
  onEnded?: () => Promise<boolean>;
  onStillWaiting?: () => void;
  resumeNonce?: number;
};

type ScrapePlayerStyle = CSSProperties & {
  [name: `--${string}`]: string | number | null | undefined;
};

const readProviderVideo = (
  player: MediaPlayerInstance | null,
): HTMLVideoElement | null => {
  const provider = player?.provider;
  if (
    provider &&
    "video" in provider &&
    provider.video instanceof HTMLVideoElement
  ) {
    return provider.video;
  }

  return null;
};

const readBufferedEnd = (player: MediaPlayerInstance): number => {
  const video = readProviderVideo(player);
  if (video) {
    return getTimeRangesEnd(video.buffered) ?? 0;
  }

  return 0;
};

const isSpuriousEndPosition = (player: MediaPlayerInstance) => {
  const { currentTime, duration } = player;
  const bufferedEnd = readBufferedEnd(player);
  if (!Number.isFinite(duration) || duration <= 0) {
    return false;
  }

  return currentTime >= Math.max(0, duration - 1) && bufferedEnd < 1;
};

export function VidstackScrapeEngine({
  manifest,
  title,
  poster,
  progressKey,
  imdbId = null,
  isTv = false,
  className,
  autoPlay = true,
  onFatalError,
  onMediaReady,
  onEnded,
  onStillWaiting,
  resumeNonce = 0,
}: VidstackScrapeEngineProps) {
  const playUrl = manifest.url;
  const streamKind: ScrapeStreamKind =
    manifest.kind === "dash"
      ? "dash"
      : manifest.kind === "progressive"
        ? "mp4"
        : "hls";
  const qualities = useMemo(
    () =>
      manifest.qualities?.map((quality) => ({
        label: quality.label,
        url: quality.url,
        referer: quality.referer,
        subtitles: quality.subtitles?.map((track) => ({
          lang: track.lang,
          url: track.url,
          format: track.format,
          referer: track.referer,
          source: track.source,
        })),
      })),
    [manifest.qualities],
  );
  const referer = manifest.referer;
  const subtitles = useMemo(
    () =>
      manifest.subtitles.map((track) => ({
        lang: track.lang,
        url: track.url,
        format: track.format,
        referer: track.referer,
        source: track.source,
      })),
    [manifest.subtitles],
  );
  const audioVersions = manifest.audioVersions as
    | ScrapeAudioVersion[]
    | undefined;
  const defaultAudioLang = manifest.defaultAudioLang;
  const defaultHardSubLang = manifest.defaultHardSubLang;
  const preferredAudioLang = manifest.preferredAudioLang;
  const playerRef = useRef<MediaPlayerInstance>(null);
  const getVideoElement = useCallback(
    () => readProviderVideo(playerRef.current),
    [],
  );
  const readyRef = useRef(false);
  const syncResumeRef = useRef<(currentTime?: number) => ResumeSyncResult>(
    () => ({ hold: false, persist: true, time: 0 }),
  );
  const startedRef = useRef(false);
  const fatalReportedRef = useRef(false);
  const hlsHopLockRef = useRef(false);
  const dashCleanupRef = useRef<(() => void) | null>(null);
  const hlsAudioDetachRef = useRef<(() => void) | null>(null);
  const hopFromHlsFailureRef = useRef<() => void>(() => undefined);
  const onMediaReadyRef = useRef(onMediaReady);
  const onFatalErrorRef = useRef(onFatalError);
  const onStillWaitingRef = useRef(onStillWaiting);
  onMediaReadyRef.current = onMediaReady;
  onFatalErrorRef.current = onFatalError;
  onStillWaitingRef.current = onStillWaiting;

  const publishMediaReady = useCallback(() => {
    if (!hasVideoPlaybackData(readProviderVideo(playerRef.current))) return;
    createMediaReadyHandler(() => onMediaReadyRef.current?.(true), readyRef)();
  }, []);
  const markMediaReady = useCallback(
    (currentTime?: number) => {
      if (syncResumeRef.current(currentTime).hold) {
        return;
      }
      publishMediaReady();
    },
    [publishMediaReady],
  );
  const { resumeTime, persist, persistImmediate } =
    usePlaybackProgress(progressKey);
  const playheadKey = progressStorageKey(progressKey);
  const resumeTarget = useCallback(
    () => sourceSwitchStartPosition(resumeTime, readLivePlayhead(playheadKey)),
    [playheadKey, resumeTime],
  );
  const playbackQuality = useAppSettingsStore((state) => state.playbackQuality);
  const playbackEnglishSubtitles = useAppSettingsStore(
    (state) => state.playbackEnglishSubtitles,
  );
  const [hlsAudioMenu, setHlsAudioMenu] = useState<VidstackHlsAudioMenu | null>(
    null,
  );
  const [audioLang, setAudioLang] = useState(() =>
    initialScrapeAudioLang(audioVersions, defaultAudioLang),
  );
  const [hardSubLang, setHardSubLang] = useState(defaultHardSubLang ?? "off");
  const [duration, setDuration] = useState(0);

  useEffect(() => {
    setAudioLang(initialScrapeAudioLang(audioVersions, defaultAudioLang));
    setHardSubLang(defaultHardSubLang ?? "off");
  }, [audioVersions, defaultAudioLang, defaultHardSubLang]);

  const trackPreferencesKey = useMemo(
    () => trackPreferenceStorageKey(progressKey),
    [progressKey.contentId, progressKey.mediaType],
  );

  const handleAudioLangChange = useCallback(
    (lang: string) => {
      if (!audioVersions?.length) {
        return;
      }

      setAudioLang(lang);
      updateTrackPreferences(trackPreferencesKey, { audioLang: lang });

      const next = audioVersions.find((version) => version.lang === lang);
      const stillValid = next?.hardSubs?.some(
        (track) => track.lang === hardSubLang,
      );
      if (!stillValid && hardSubLang !== "off") {
        setHardSubLang("off");
      }
      setQualityIndex(0);
    },
    [audioVersions, hardSubLang, trackPreferencesKey],
  );

  const handleHardSubLangChange = useCallback((lang: string) => {
    setHardSubLang(lang);
    setQualityIndex(0);
  }, []);

  const audioVariantMenu = useMemo(() => {
    if (!audioVersions?.length) {
      return undefined;
    }

    if (!shouldShowScrapeAudioVariantMenu(audioVersions, audioLang)) {
      return undefined;
    }

    return {
      audioVersions,
      audioLang: audioLang || audioVersions[0]?.lang || "",
      hardSubLang,
      onAudioLangChange: handleAudioLangChange,
      onHardSubLangChange: handleHardSubLangChange,
    };
  }, [
    audioLang,
    audioVersions,
    handleAudioLangChange,
    handleHardSubLangChange,
    hardSubLang,
  ]);

  const variantRawUrl = useMemo(() => {
    if (!audioVersions?.length || !audioLang) {
      return null;
    }
    return resolveScrapeAudioVariantUrl(audioVersions, audioLang, hardSubLang);
  }, [audioLang, audioVersions, hardSubLang]);

  const variantPlayUrl = useMemo(() => {
    if (!variantRawUrl) {
      return null;
    }
    if (isScrapePlayProxyUrl(variantRawUrl)) {
      return relativeScrapePlayUrl(variantRawUrl);
    }
    const refresh = extractScrapePlaybackRefreshFromPlayUrl(playUrl);
    return buildScrapePlayUrl({
      url: variantRawUrl,
      referer,
      refresh,
    });
  }, [playUrl, referer, variantRawUrl]);

  const qualityOptions = useMemo(
    () =>
      buildScrapeQualityPlayOptions(
        variantPlayUrl ?? playUrl,
        qualities,
        referer,
        subtitles,
      ),
    [playUrl, qualities, referer, subtitles, variantPlayUrl],
  );
  const [qualityIndex, setQualityIndex] = useState(() =>
    pickScrapeQualityIndexForPreference(qualityOptions, playbackQuality),
  );
  const activeOption = qualityOptions[qualityIndex] ?? qualityOptions[0];
  const activePlayUrl = activeOption?.playUrl ?? playUrl;
  const { sync: syncResume } = useResumePlayback({
    targetSeconds: resumeTarget(),
    resetKey: activePlayUrl,
    getMedia: () => readProviderVideo(playerRef.current),
    seekTo: (seconds) => {
      const player = playerRef.current;
      if (!player) {
        return;
      }
      // The raw video element can sit on the saved time while the clock and
      // slider stay at 0. Vidstack only moves those when the player seeks.
      player.currentTime = seconds;
      player.remoteControl.seek(seconds);
    },
    onHoldReleased: publishMediaReady,
  });
  syncResumeRef.current = syncResume;
  useVidstackResumeClock(
    resumeTarget() > 1,
    activePlayUrl,
    () => playerRef.current,
    () => readProviderVideo(playerRef.current),
  );
  const activePlaybackUrl = useMemo(() => {
    if (!activePlayUrl.startsWith("/")) {
      return toStreamOriginUrl(activePlayUrl);
    }

    try {
      return toStreamOriginUrl(
        new URL(activePlayUrl, window.location.href).toString(),
      );
    } catch {
      return activePlayUrl;
    }
  }, [activePlayUrl]);
  const playerSrc = useMemo(
    () => buildScrapeMediaPlayerSrc(activePlaybackUrl, streamKind),
    [activePlaybackUrl, streamKind],
  );

  const activeSubtitles = useMemo(() => {
    const fromAudio = resolveActiveSubtitles({
      audioVersions,
      audioLang,
    });
    if (fromAudio.length > 0) {
      return fromAudio;
    }
    return activeOption?.subtitles ?? subtitles ?? [];
  }, [activeOption?.subtitles, audioLang, audioVersions, subtitles]);

  // Vidstack recreates a track when any of its props change. The preference
  // hook controls the selected mode without changing the track's default prop.
  const textTracks = useMemo(
    () => buildScrapeSubtitleTracks(activeSubtitles, referer),
    [activeSubtitles, referer],
  );

  useDedupeVidstackTextTracks(playerRef, textTracks.length > 0);

  const { segments: introDbSegments } = useIntroDbSegments(
    progressKey,
    duration,
    imdbId,
  );
  const introDbChapters = useMemo(
    () => buildIntroDbChaptersVtt(introDbSegments),
    [introDbSegments],
  );
  const introDbChapterGradient = useMemo(
    () => buildIntroDbChapterGradient(introDbSegments, duration),
    [duration, introDbSegments],
  );
  const introDbPlayerStyle: ScrapePlayerStyle | undefined =
    introDbChapterGradient
      ? ({
          "--nyumat-introdb-chapter-gradient": introDbChapterGradient,
        } as ScrapePlayerStyle)
      : undefined;

  useClosestEnglishSubtitle({
    tracks: textTracks,
    duration,
    scopeKey: trackPreferencesKey,
    sourceKey: activePlayUrl,
    preferEnglishSubtitles: playbackEnglishSubtitles,
    preferredAudioLang,
    hasMuxedEnglishTrack: () => {
      const list = playerRef.current?.textTracks;
      if (!list) {
        return false;
      }
      const loaded =
        typeof list.toArray === "function" ? list.toArray() : Array.from(list);
      const sidecarIds = new Set(textTracks.map((track) => track.id));
      return loaded.some((track) => {
        if (!track) {
          return false;
        }
        return (
          (track.kind === "subtitles" || track.kind === "captions") &&
          !sidecarIds.has(track.id) &&
          trackMatchesLanguage(track, "english")
        );
      });
    },
  });

  usePlaybackTrackPreferences(
    playerRef,
    progressKey,
    activePlayUrl,
    preferredAudioLang,
    { preferEnglishSubtitles: playbackEnglishSubtitles },
  );

  const subtitleOffset = useVidstackSubtitleOffset(
    playerRef,
    progressKey,
    activeSubtitles.length > 0,
  );
  const subtitleAppearance = useSubtitleAppearance(playerRef);
  useSubtitleOffsetKeyboardShortcuts({
    offsetSeconds: subtitleOffset.offsetSeconds,
    onOffsetChange: subtitleOffset.setOffsetSeconds,
    visible: subtitleOffset.hasTracks,
  });

  const hopFromHlsFailure = useCallback(() => {
    if (hlsHopLockRef.current) {
      return;
    }
    hlsHopLockRef.current = true;
    queueMicrotask(() => {
      hlsHopLockRef.current = false;
    });

    if (
      qualityIndex < qualityOptions.length - 1 &&
      !isAbrOnlyQualityFailover(qualityOptions)
    ) {
      setQualityIndex((index) => index + 1);
      return;
    }

    if (fatalReportedRef.current) {
      return;
    }
    fatalReportedRef.current = true;
    onFatalErrorRef.current?.();
  }, [qualityIndex, qualityOptions]);
  hopFromHlsFailureRef.current = hopFromHlsFailure;

  const handleProviderChange = useCallback(
    (provider: MediaProviderAdapter | null) => {
      if (!provider) {
        return;
      }

      if (autoPlay && isVideoProvider(provider)) {
        provider.video.muted = false;
        provider.video.volume = 1;
      }

      if (
        streamKind === "mp4" &&
        activePlaybackUrl.startsWith("http") &&
        isVidnestClientOnlyCdn(activePlaybackUrl) &&
        isVideoProvider(provider)
      ) {
        // hakunaymatata CDN rejects range requests that carry a site referer.
        provider.video.setAttribute("referrerpolicy", "no-referrer");
      }

      if (isHLSProvider(provider)) {
        provider.library = Hls;
        const hlsConfig =
          manifest.providerId === "direct" &&
          activePlaybackUrl.includes("/transcode/")
            ? transcodeHlsPlayerConfig()
            : buildScrapeVodHlsConfig();
        const preferEnglish = scrapePlaybackPrefersEnglishAudio(
          manifest.defaultAudioLang,
          manifest.preferredAudioLang,
        );
        const inband = createInbandAudioLoaders({
          preferredAudioLang: preferEnglish
            ? "en"
            : manifest.preferredAudioLang || manifest.defaultAudioLang,
        });
        provider.config = mergeScrapeHlsClientAuthConfig({
          ...hlsConfig,
          ...(preferEnglish ? { audioPreference: { lang: "en" } } : {}),
          fLoader: inband.fLoader,
          pLoader: inband.pLoader,
        });
        provider.onInstance((hls) => {
          if (preferEnglish) {
            preferBingrEnglishAudio(hls);
          }
          configureScrapeHlsInstance(hls, {
            onRecoveryExhausted: () => {
              hopFromHlsFailureRef.current();
            },
          });
          hlsAudioDetachRef.current?.();
          const publishHlsAudio = () => {
            const tracks = hls.audioTracks.map((track, index) => ({
              index,
              label: track.name || track.lang || "Audio",
              lang: track.lang ?? "",
            }));
            if (tracks.length < 2) {
              setHlsAudioMenu(null);
              return;
            }
            setHlsAudioMenu({
              tracks,
              selectedIndex: hls.audioTrack,
              onSelect: (index) => {
                hls.audioTrack = index;
                setHlsAudioMenu((current) =>
                  current ? { ...current, selectedIndex: index } : current,
                );
              },
            });
          };
          hls.on(Hls.Events.MANIFEST_PARSED, publishHlsAudio);
          hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, publishHlsAudio);
          hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, publishHlsAudio);
          publishHlsAudio();
          hlsAudioDetachRef.current = () => {
            hls.off(Hls.Events.MANIFEST_PARSED, publishHlsAudio);
            hls.off(Hls.Events.AUDIO_TRACKS_UPDATED, publishHlsAudio);
            hls.off(Hls.Events.AUDIO_TRACK_SWITCHED, publishHlsAudio);
          };
        });
        return;
      }

      if (isDASHProvider(provider)) {
        dashCleanupRef.current?.();
        dashCleanupRef.current =
          configureVidstackDashProvider(provider, {
            getVideo: () => readProviderVideo(playerRef.current),
            onRecoveryExhausted: () => {
              hopFromHlsFailureRef.current();
            },
          }) ?? null;
        return;
      }
    },
    [
      activePlaybackUrl,
      autoPlay,
      manifest.defaultAudioLang,
      manifest.preferredAudioLang,
      manifest.providerId,
      streamKind,
    ],
  );

  useEffect(
    () => () => {
      hlsAudioDetachRef.current?.();
      hlsAudioDetachRef.current = null;
    },
    [],
  );

  const normalizeSpuriousStartupPosition = useCallback(() => {
    const player = playerRef.current;
    if (!player || resumeTarget() > 0) {
      return;
    }

    if (!isSpuriousEndPosition(player)) {
      return;
    }

    player.currentTime = 0;
  }, [resumeTarget]);

  const updateDuration = useCallback((nextDuration: number) => {
    if (Number.isFinite(nextDuration) && nextDuration > 0) {
      setDuration((currentDuration) => currentDuration || nextDuration);
    }
  }, []);

  const handleLoadedMetadata = useCallback(() => {
    const player = playerRef.current;
    if (player) {
      updateDuration(player.duration);
    }
    normalizeSpuriousStartupPosition();
  }, [normalizeSpuriousStartupPosition, updateDuration]);

  const attemptPlaybackStart = useCallback(() => {
    const player = playerRef.current;
    if (!player) {
      return;
    }

    const video = readProviderVideo(player);
    if (!video) return;
    const isCurrentlyPlaying = !video.paused && hasVideoPlaybackData(video);
    const decision = decidePlaybackAutoStart({
      autoPlay,
      hasStarted: startedRef.current,
      isCurrentlyPlaying,
    });

    if (decision === "already-playing") {
      startedRef.current = true;
      markMediaReady();
      return;
    }

    if (decision === "skip") {
      return;
    }

    player.muted = false;
    player.volume = 1;
    video.muted = false;
    video.volume = 1;
    void requestVideoPlay(video).then(() => {
      if (!video.paused && hasVideoPlaybackData(video)) {
        startedRef.current = true;
        markMediaReady();
      }
    });
  }, [autoPlay, markMediaReady]);

  const handleCanPlay = useCallback(() => {
    const player = playerRef.current;
    if (!player) {
      return;
    }

    updateDuration(player.duration);
    syncResumeRef.current(player.currentTime);
    attemptPlaybackStart();
    normalizeSpuriousStartupPosition();
  }, [attemptPlaybackStart, normalizeSpuriousStartupPosition, updateDuration]);

  const handleLoadedData = useCallback(() => {
    attemptPlaybackStart();
  }, [attemptPlaybackStart]);

  const handlePlaying = useCallback(() => {
    if (!hasVideoPlaybackData(readProviderVideo(playerRef.current))) return;
    startedRef.current = true;
    markMediaReady();
  }, [markMediaReady]);

  const handleTimeUpdate = useCallback(
    (detail: { currentTime: number }) => {
      const player = playerRef.current;
      if (!player) {
        return;
      }

      const status = syncResumeRef.current(detail.currentTime);
      if (!status.hold && status.time > 0) {
        publishMediaReady();
      }

      if (status.persist) {
        rememberLivePlayhead(playheadKey, status.time);
        persist(status.time, player.duration);
      }
    },
    [persist, playheadKey, publishMediaReady],
  );

  const handleEnded = useCallback(() => {
    const player = playerRef.current;
    if (!player) {
      return;
    }

    persistImmediate(player.currentTime, player.duration);
    void onEnded?.();
  }, [onEnded, persistImmediate]);

  const handlePlaybackError = useCallback(
    (_detail: MediaErrorDetail) => {
      // hls.js fatals come through onHlsError. Ignoring MediaError for HLS
      // avoids aborting streams mid-buffer (VidSrc often emits a startup
      // MediaError right before the first frame).
      if (streamKind === "hls") {
        return;
      }

      if (
        qualityIndex < qualityOptions.length - 1 &&
        !isAbrOnlyQualityFailover(qualityOptions)
      ) {
        setQualityIndex((index) => index + 1);
        return;
      }

      if (fatalReportedRef.current) {
        return;
      }
      fatalReportedRef.current = true;
      onFatalErrorRef.current?.();
    },
    [qualityIndex, qualityOptions, streamKind],
  );

  const handleHlsError = useCallback(
    (detail: ErrorData) => {
      const midstream =
        startedRef.current ||
        isScrapeHlsMidstream(readProviderVideo(playerRef.current));
      if (!shouldFailoverScrapeHlsFatal(detail, midstream)) {
        return;
      }

      hopFromHlsFailure();
    },
    [hopFromHlsFailure],
  );

  useEffect(() => {
    setQualityIndex(
      pickScrapeQualityIndexForPreference(qualityOptions, playbackQuality),
    );
  }, [playbackQuality, qualityOptions]);

  useEffect(() => {
    startedRef.current = false;
    readyRef.current = false;
    fatalReportedRef.current = false;
    hlsHopLockRef.current = false;
    dashCleanupRef.current?.();
    dashCleanupRef.current = null;
    setDuration(0);
  }, [activePlayUrl]);

  useEffect(() => {
    if (streamKind !== "dash") {
      return undefined;
    }

    return installScrapeDashRuntimeGuards();
  }, [activePlayUrl, streamKind]);

  useEffect(() => {
    if (!autoPlay) {
      return undefined;
    }

    const tick = () => {
      if (
        document.visibilityState === "visible" &&
        !readyRef.current &&
        !fatalReportedRef.current
      ) {
        attemptPlaybackStart();
      }
    };
    tick();
    const interval = window.setInterval(tick, 1500);
    return () => window.clearInterval(interval);
  }, [activePlayUrl, attemptPlaybackStart, autoPlay]);

  const settleStartupPlay = useCallback(
    (visibilityState: string) => {
      const player = playerRef.current;
      const video =
        readProviderVideo(player) ??
        document.querySelector(".nyumat-scrape-player video");
      restartPlaybackAfterHidden({
        visibilityState,
        hasStarted: startedRef.current,
        isReady: readyRef.current,
        pause: () => {
          if (video instanceof HTMLVideoElement) {
            video.pause();
            return;
          }
          void player?.pause();
        },
        start: () => {
          attemptPlaybackStart();
        },
      });
    },
    [attemptPlaybackStart],
  );

  useVisibleStartupTimeout({
    resetKey: `${activePlayUrl}:${resumeNonce}`,
    enabled: autoPlay,
    timeoutMs: vidstackScrapeStartTimeoutMs(activePlayUrl),
    isReady: () =>
      fatalReportedRef.current || startedRef.current || readyRef.current,
    onTimeout: () => {
      onStillWaitingRef.current?.();
    },
  });

  useEffect(() => {
    if (!autoPlay || resumeNonce === 0) {
      return;
    }
    settleStartupPlay("visible");
  }, [autoPlay, resumeNonce, settleStartupPlay]);

  useEffect(() => {
    if (!autoPlay) {
      return undefined;
    }

    const onVisibilityChange = () => {
      settleStartupPlay(document.visibilityState);
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", onVisibilityChange);
    };
  }, [activePlayUrl, autoPlay, settleStartupPlay]);

  useEffect(() => {
    const refresh = extractScrapePlaybackRefreshFromPlayUrl(activePlayUrl);
    if (!refresh) {
      return;
    }

    const keepSessionWarm = () => {
      void fetch(activePlayUrl, {
        method: "GET",
        cache: "no-store",
      }).catch(() => undefined);
    };

    keepSessionWarm();
    const interval = setInterval(keepSessionWarm, SCRAPE_SESSION_KEEPALIVE_MS);
    return () => clearInterval(interval);
  }, [activePlayUrl]);

  return (
    <div className={cn("relative h-full w-full", className)}>
      <AmbientGlowLayer getVideo={getVideoElement} />
      <PlayerSurface>
        <MediaPlayer
          key={manifest.id}
          ref={playerRef}
          className="nyumat-scrape-player h-full w-full"
          style={introDbPlayerStyle}
          src={playerSrc}
          title={title}
          poster={poster ?? undefined}
          autoPlay={autoPlay}
          muted={false}
          volume={1}
          streamType="on-demand"
          playsInline
          load="eager"
          logLevel="silent"
          onProviderChange={handleProviderChange}
          onLoadedMetadata={handleLoadedMetadata}
          onLoadedData={handleLoadedData}
          onCanPlay={handleCanPlay}
          onPlaying={handlePlaying}
          onDurationChange={updateDuration}
          onTimeUpdate={handleTimeUpdate}
          onEnded={handleEnded}
          onError={handlePlaybackError}
          onHlsError={handleHlsError}
        >
          <MediaProvider>
            {textTracks.map((track) => (
              <Track
                key={track.id}
                id={track.id}
                src={track.src}
                kind="subtitles"
                label={track.label}
                lang={track.lang}
                type={track.type}
                default={track.default}
              />
            ))}
            {introDbChapters ? (
              <Track
                id="introdb-chapters"
                content={introDbChapters}
                kind="chapters"
                label="TheIntroDB segments"
                type="vtt"
                default
              />
            ) : null}
          </MediaProvider>
          <MediaAnnouncer />
          <Poster className="vds-poster" alt="" />
          <ScrapeVideoLayout
            audioVariant={audioVariantMenu}
            hlsAudio={hlsAudioMenu ?? undefined}
            subtitleOffset={{
              offsetSeconds: subtitleOffset.offsetSeconds,
              onOffsetChange: subtitleOffset.setOffsetSeconds,
              visible: subtitleOffset.hasTracks,
            }}
            subtitleAppearance={{
              appearance: subtitleAppearance.appearance,
              onAppearanceChange: subtitleAppearance.setAppearance,
              onAppearanceReset: subtitleAppearance.resetAppearance,
            }}
          />
          <VidstackIntroDbSegmentControl
            segments={introDbSegments}
            isTv={isTv ?? progressKey.mediaType === "tv"}
            onAdvanceToNextEpisode={onEnded}
          />
        </MediaPlayer>
      </PlayerSurface>
    </div>
  );
}
