"use client";

import { SessionPlaybackSettingsMenu } from "@/components/media/controls/session-playback-settings-menu";

import {
  isDASHProvider,
  isHLSProvider,
  MediaPlayer,
  MediaProvider,
  type MediaPlayerInstance,
  type MediaProviderAdapter,
} from "@vidstack/react";
import {
  defaultLayoutIcons,
  DefaultVideoLayout,
} from "@vidstack/react/player/layouts/default";
import Hls, { type ErrorData } from "hls.js";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { AmbientGlowLayer } from "@/components/media/ambient-glow-layer";
import { PlaybackErrorView } from "@/components/media/controls/playback-error-view";
import { SymmetricWave } from "@/components/media/controls/symmetric-wave";
import { PlayerSurface } from "@/components/media/player-surface";
import { MoviStreamPlayer } from "@/components/media/movi-stream-player";
import { MoviScrapeEngine } from "@/components/media/engines/movi-scrape-engine";
import { VidstackScrapeEngine } from "@/components/media/engines/vidstack-scrape-engine";
import { useDirectPlaybackOrchestrator } from "@/hooks/use-direct-playback-orchestrator";
import { usePlayerEngine } from "@/hooks/use-movi-preview";
import { usePlaybackProgress } from "@/hooks/use-playback-progress";
import type { EngineErrorKind } from "@/lib/direct/playbackFailure";
import {
  engineRecoveryActions,
  playbackFailureFromMessage,
  playbackFailureFromReason,
  type PlaybackFailure,
  type PlaybackStatusAction,
} from "@/lib/playback/playback-failure";
import {
  directEngineSourceUrl,
  directEngineStreamKind,
  engineSourceUrl,
  nextFallbackEngine,
  selectDirectPlaybackEngine,
  toDirectStream,
  type DirectPlaybackEngine as DirectEngineKind,
  type DirectStream,
  type PlayableManifest,
} from "@tvtvme/playback";
import { installScrapeDashRuntimeGuards } from "@/lib/scrape/dash-quality";
import { configureVidstackDashProvider } from "@/lib/scrape/dash-vod-config";
import {
  buildDirectMediaPlayerSrc,
  inferScrapeStreamKind,
} from "@/lib/scrape/stream-kind";
import {
  configureScrapeHlsInstance,
  isScrapeHlsMidstream,
  shouldFailoverScrapeHlsFatal,
} from "@/lib/scrape/hls-quality";
import { HLS_FAST_START } from "@/lib/playback/hls-fast-start";
import {
  directFilePlaybackMode,
  directPlaybackFileQueue,
} from "@/lib/direct/next-direct-file";
import { manifestSessionKey } from "@/lib/playback/to-playable-manifest";
import { preferredAudioLangForTranslation } from "@/lib/scrape/anime/audio-preference";
import { useEpisodeStore } from "@/lib/stores/episode-store";
import { useServerStore } from "@/lib/stores/server-store";
import {
  createMediaReadyHandler,
  hasVideoPlaybackData,
  isDirectStartupReady,
  requestVideoPlay,
} from "@/lib/playback/media-ready";
import {
  progressStorageKey,
  type PlaybackProgressKey,
} from "@/lib/playback/progress-storage";
import {
  readLivePlayhead,
  rememberLivePlayhead,
  sourceSwitchStartPosition,
} from "@/lib/playback/source-switch-resume";
import {
  applyTranscodeHlsRuntimeConfig,
  bindHlsStartPosition,
  decidePlaybackAutoStart,
  ensurePlaybackAtStart,
  restartPlaybackAfterHidden,
  HLS_START_AT_ZERO_CONFIG,
  hlsStartPosition,
  isStartPositionDrifted,
  shouldEnforceVidstackStartAtZero,
  transcodeHlsPlayerConfig,
  vidstackScrapeStartTimeoutMs,
} from "@/lib/playback/playbackStart";
import {
  useResumePlayback,
  useVidstackResumeClock,
} from "@/lib/playback/use-resume-playback";
import {
  registerPlaybackProgressFlush,
  unregisterPlaybackProgressFlush,
} from "@/lib/playback/progress-flush";
import { useVisibleStartupTimeout } from "@/lib/playback/use-visible-startup-timeout";
import { cn } from "@/lib/utils";

import "@vidstack/react/player/styles/default/theme.css";
import "@vidstack/react/player/styles/default/layouts/video.css";
import "@/components/media/player-caption-cue.css";
import "../vidstack-clock.css";

type DirectPlaybackEngineProps = {
  manifest: PlayableManifest;
  title: string;
  poster?: string | null;
  progressKey: PlaybackProgressKey;
  imdbId?: string | null;
  isTv?: boolean;
  className?: string;
  onFatalError: () => void;
  onMediaReady?: (ready: boolean) => void;
  onEnded?: () => Promise<boolean>;
  onRetry?: () => void;
  onNextSource?: () => void;
};

type DirectOrchestratorProps = {
  stream: DirectStream;
  candidates?: DirectStream[];
  title: string;
  poster?: string | null;
  progressKey: PlaybackProgressKey;
  className?: string;
  onStreamFailed: () => void;
  onRetry?: () => void;
  onNextSource?: () => void;
  onMediaReady?: (ready: boolean) => void;
  onEnded?: () => Promise<boolean>;
};

type EngineErrorDetail = {
  kind: EngineErrorKind;
};

function VidstackDirectPlayer({
  stream,
  engine,
  title,
  poster,
  progressKey,
  onError,
  onMediaReady,
  onEnded,
}: {
  stream: DirectStream;
  engine: Extract<DirectEngineKind, "vidstack-hls" | "vidstack-direct">;
  title?: string;
  poster?: string | null;
  progressKey: PlaybackProgressKey;
  onError: (detail: EngineErrorDetail) => void;
  onMediaReady?: (ready: boolean) => void;
  onEnded?: () => Promise<boolean>;
}) {
  const [layoutReady, setLayoutReady] = useState(false);
  const playerRef = useRef<MediaPlayerInstance>(null);
  const startedRef = useRef(false);
  const settledRef = useRef(false);
  const readyRef = useRef(false);
  const hlsCleanupRef = useRef<(() => void) | null>(null);
  const dashCleanupRef = useRef<(() => void) | null>(null);
  const { resumeTime, persist, persistImmediate } =
    usePlaybackProgress(progressKey);
  const persistRef = useRef(persist);
  const persistImmediateRef = useRef(persistImmediate);
  persistRef.current = persist;
  persistImmediateRef.current = persistImmediate;
  const sourceUrl = engineSourceUrl(stream, engine);
  const streamKind = inferScrapeStreamKind(sourceUrl);
  const playheadKey = progressStorageKey(progressKey);
  const startAt = hlsStartPosition(
    sourceSwitchStartPosition(resumeTime, readLivePlayhead(playheadKey)),
  );
  const enforceStartAtZero = shouldEnforceVidstackStartAtZero(
    engine,
    sourceUrl,
    startAt,
  );

  const getVideoElement = useCallback((): HTMLVideoElement | null => {
    const player = playerRef.current;
    const providerVideo =
      player?.provider && "video" in player.provider
        ? player.provider.video
        : null;
    if (providerVideo instanceof HTMLVideoElement) {
      return providerVideo;
    }
    const fallback = player?.el?.querySelector("video");
    return fallback instanceof HTMLVideoElement ? fallback : null;
  }, []);

  const publishMediaReady = useCallback(() => {
    if (settledRef.current || !hasVideoPlaybackData(getVideoElement())) {
      return;
    }
    settledRef.current = true;
    createMediaReadyHandler(() => onMediaReady?.(true), readyRef)();
  }, [getVideoElement, onMediaReady]);

  const { sync: syncResume } = useResumePlayback({
    targetSeconds: startAt,
    resetKey: `${engine}:${sourceUrl}`,
    getMedia: () => getVideoElement(),
    seekTo: (seconds) => {
      const player = playerRef.current;
      if (!player) {
        return;
      }
      player.currentTime = seconds;
      player.remoteControl.seek(seconds);
    },
    onHoldReleased: publishMediaReady,
  });
  useVidstackResumeClock(
    startAt > 1,
    `${engine}:${sourceUrl}`,
    () => playerRef.current,
    () => getVideoElement(),
  );

  useEffect(() => {
    setLayoutReady(true);
  }, []);

  const markPlaybackReady = useCallback(
    (currentTime?: number) => {
      if (syncResume(currentTime).hold) {
        return;
      }
      publishMediaReady();
    },
    [publishMediaReady, syncResume],
  );

  const attemptPlaybackStart = useCallback(() => {
    const player = playerRef.current;
    if (!player) {
      return;
    }

    const video = getVideoElement();
    const isCurrentlyPlaying =
      video instanceof HTMLVideoElement &&
      !video.paused &&
      hasVideoPlaybackData(video);
    const decision = decidePlaybackAutoStart({
      autoPlay: true,
      hasStarted: startedRef.current,
      isCurrentlyPlaying,
    });

    if (decision === "already-playing") {
      if (enforceStartAtZero && !settledRef.current && video) {
        ensurePlaybackAtStart(video);
      }
      startedRef.current = true;
      markPlaybackReady();
      return;
    }

    if (decision === "skip") {
      return;
    }

    player.muted = false;
    player.volume = 1;
    if (video instanceof HTMLVideoElement) {
      video.muted = false;
      video.volume = 1;
      // readyState 0 still needs play(). Waiting for HAVE_CURRENT_DATA never
      // starts the fetch, so the element stays at readyState 0.
      void requestVideoPlay(video).then(() => {
        if (!video.paused && hasVideoPlaybackData(video)) {
          startedRef.current = true;
          markPlaybackReady();
        }
      });
      return;
    }

    void player
      .play()
      .then(() => {
        if (!player.paused && hasVideoPlaybackData(getVideoElement())) {
          startedRef.current = true;
          markPlaybackReady();
        }
      })
      .catch(() => undefined);
  }, [enforceStartAtZero, getVideoElement, markPlaybackReady]);

  const handleCanPlay = useCallback(() => {
    const video = getVideoElement();
    syncResume(video?.currentTime);
    attemptPlaybackStart();
    if (video instanceof HTMLVideoElement && video.readyState >= 2) {
      markPlaybackReady(video.currentTime);
    }
  }, [attemptPlaybackStart, getVideoElement, markPlaybackReady, syncResume]);

  useEffect(() => {
    startedRef.current = false;
    settledRef.current = false;
    readyRef.current = false;
    hlsCleanupRef.current?.();
    hlsCleanupRef.current = null;
    dashCleanupRef.current?.();
    dashCleanupRef.current = null;
  }, [engine, sourceUrl]);

  useEffect(() => {
    if (streamKind !== "dash") {
      return undefined;
    }

    return installScrapeDashRuntimeGuards();
  }, [sourceUrl, streamKind]);

  const handleProviderChange = useCallback(
    (provider: MediaProviderAdapter | null) => {
      hlsCleanupRef.current?.();
      hlsCleanupRef.current = null;
      dashCleanupRef.current?.();
      dashCleanupRef.current = null;

      if (!isHLSProvider(provider) && !isDASHProvider(provider)) return;

      if (isDASHProvider(provider)) {
        dashCleanupRef.current =
          configureVidstackDashProvider(provider, {
            getVideo: getVideoElement,
            onRecoveryExhausted: () => {
              onError({ kind: "error" });
            },
          }) ?? null;
        return;
      }

      const transcodeHls = sourceUrl.includes("/transcode/");
      provider.library = Hls;
      provider.config = transcodeHls
        ? transcodeHlsPlayerConfig()
        : {
            ...HLS_FAST_START,
            ...HLS_START_AT_ZERO_CONFIG,
            startPosition: 0,
            manifestLoadingMaxRetry: 1,
            manifestLoadingRetryDelay: 500,
            manifestLoadingTimeOut: 20_000,
            levelLoadingMaxRetry: 1,
            levelLoadingRetryDelay: 500,
            levelLoadingTimeOut: 20_000,
            fragLoadingMaxRetry: 2,
            fragLoadingRetryDelay: 500,
            fragLoadingTimeOut: 20_000,
          };

      provider.onInstance((hls) => {
        if (transcodeHls) {
          applyTranscodeHlsRuntimeConfig(hls.config);
          // Vidstack may already have started the load with the 10s/20s
          // defaults. Those policies are copied per request, so restart.
          if (hls.url && hls.media) {
            const url = hls.url;
            hls.stopLoad();
            hls.loadSource(url);
            hls.startLoad(-1);
          }
        }
        configureScrapeHlsInstance(hls);
        const startPositionCleanup = bindHlsStartPosition(
          hls,
          getVideoElement,
          0,
        );
        const onHlsError = (_event: string, data: ErrorData) => {
          const midstream =
            settledRef.current || isScrapeHlsMidstream(getVideoElement());
          if (!shouldFailoverScrapeHlsFatal(data, midstream)) {
            return;
          }
          onError({ kind: "error" });
        };
        hls.on(Hls.Events.ERROR, onHlsError);
        hlsCleanupRef.current = () => {
          startPositionCleanup();
          hls.off(Hls.Events.ERROR, onHlsError);
        };
      });
    },
    [getVideoElement, onError, sourceUrl],
  );

  useEffect(
    () => () => {
      hlsCleanupRef.current?.();
      hlsCleanupRef.current = null;
      dashCleanupRef.current?.();
      dashCleanupRef.current = null;
    },
    [engine, sourceUrl],
  );

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible" && !readyRef.current) {
        attemptPlaybackStart();
      }
    };
    tick();
    const interval = window.setInterval(tick, 800);
    return () => window.clearInterval(interval);
  }, [engine, sourceUrl, attemptPlaybackStart]);

  useVisibleStartupTimeout({
    resetKey: `${engine}:${sourceUrl}`,
    enabled: true,
    timeoutMs: vidstackScrapeStartTimeoutMs(sourceUrl),
    isReady: () => isDirectStartupReady(readyRef.current, getVideoElement()),
    onTimeout: () => onError({ kind: "timeout" }),
  });

  useEffect(() => {
    const onVisibilityChange = () => {
      const player = playerRef.current;
      const video = getVideoElement();
      restartPlaybackAfterHidden({
        visibilityState: document.visibilityState,
        hasStarted: startedRef.current,
        isReady: readyRef.current,
        pause: () => {
          if (video) {
            video.pause();
            return;
          }
          void player?.pause();
        },
        start: () => {
          attemptPlaybackStart();
        },
      });
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", onVisibilityChange);
    };
  }, [attemptPlaybackStart, engine, getVideoElement, sourceUrl]);

  useEffect(() => {
    const persistNow = () => {
      const player = playerRef.current;
      if (!player || !settledRef.current) {
        return;
      }
      persistImmediateRef.current(player.currentTime, player.duration);
    };
    window.addEventListener("pagehide", persistNow);
    registerPlaybackProgressFlush(persistNow);
    return () => {
      window.removeEventListener("pagehide", persistNow);
      unregisterPlaybackProgressFlush(persistNow);
      persistNow();
    };
  }, [engine, sourceUrl]);

  const src = useMemo(
    () => buildDirectMediaPlayerSrc(sourceUrl, engine, stream.mime),
    [sourceUrl, engine, stream.mime],
  );

  return (
    <div className="relative h-full w-full">
      <AmbientGlowLayer getVideo={getVideoElement} />
      <PlayerSurface>
        <MediaPlayer
          key={`${engine}:${sourceUrl}`}
          ref={playerRef}
          className="nyumat-direct-stream-player h-full w-full"
          title={title ?? stream.name}
          src={src}
          poster={poster ?? undefined}
          playsInline
          autoPlay
          muted={false}
          volume={1}
          streamType="on-demand"
          load="eager"
          logLevel="silent"
          crossOrigin="anonymous"
          onProviderChange={handleProviderChange}
          onCanPlay={handleCanPlay}
          onLoadedData={attemptPlaybackStart}
          onPlaying={() => {
            if (!hasVideoPlaybackData(getVideoElement())) return;
            startedRef.current = true;
            markPlaybackReady();
          }}
          onPause={() => {
            const player = playerRef.current;
            if (!player || !settledRef.current) {
              return;
            }
            persistImmediateRef.current(player.currentTime, player.duration);
          }}
          onEnded={() => {
            const player = playerRef.current;
            if (player) {
              persistImmediateRef.current(player.currentTime, player.duration);
            }
            void onEnded?.();
          }}
          onTimeUpdate={(detail) => {
            const status = syncResume(detail.currentTime);
            if (
              enforceStartAtZero &&
              !settledRef.current &&
              isStartPositionDrifted(detail.currentTime)
            ) {
              const video = getVideoElement();
              if (video) ensurePlaybackAtStart(video);
              return;
            }
            if (!status.hold) {
              markPlaybackReady(detail.currentTime);
            }
            const player = playerRef.current;
            if (player && status.persist && settledRef.current) {
              rememberLivePlayhead(playheadKey, status.time);
              persistRef.current(status.time, player.duration);
            }
          }}
          onError={() => {
            if (engine === "vidstack-hls") {
              return;
            }
            onError({ kind: "error" });
          }}
        >
          <MediaProvider />
          {layoutReady ? (
            <DefaultVideoLayout
              icons={defaultLayoutIcons}
              slots={{ settingsMenu: <SessionPlaybackSettingsMenu /> }}
            />
          ) : null}
        </MediaPlayer>
      </PlayerSurface>
    </div>
  );
}

function DirectEngineFailure({
  failure,
  className,
  onRetry,
  onNextSource,
  onClose,
}: {
  failure: PlaybackFailure;
  className?: string;
  onRetry?: () => void;
  onNextSource?: () => void;
  onClose: () => void;
}) {
  const actions = engineRecoveryActions({
    canRetry: true,
    canNextSource: Boolean(onNextSource),
    canChangeSource: false,
  });

  const handleAction = (action: PlaybackStatusAction) => {
    switch (action.id) {
      case "retry":
        if (onRetry) {
          onRetry();
          return;
        }
        onClose();
        return;
      case "next-source":
        onNextSource?.();
        return;
      case "change-source":
      case "iframe":
      case "resume-scraping":
      case "close":
        onClose();
        return;
      default: {
        const exhaustive: never = action.id;
        return exhaustive;
      }
    }
  };

  return (
    <PlaybackErrorView
      failure={failure}
      actions={actions}
      onAction={handleAction}
      tone="inline"
      className={className}
    />
  );
}

function DirectOrchestratorPlayback({
  stream,
  candidates,
  title,
  poster,
  className,
  progressKey,
  onStreamFailed,
  onMediaReady,
  onEnded,
  onRetry,
  onNextSource,
}: DirectOrchestratorProps) {
  const isAnimeEpisode = useEpisodeStore((state) => state.isAnimeEpisode);
  const animePreference = useServerStore((state) => state.animePreference);
  const preferredAudioLang = isAnimeEpisode
    ? preferredAudioLangForTranslation(animePreference)
    : undefined;
  const onStreamFailedRef = useRef(onStreamFailed);
  onStreamFailedRef.current = onStreamFailed;

  const {
    activeStream,
    engine,
    failed,
    failureReason,
    buffering,
    statusNote,
    playbackAttempt,
    handleEngineReady,
    handleEngineError,
  } = useDirectPlaybackOrchestrator({
    stream,
    candidates,
    onReady: () => onMediaReady?.(true),
    onExhausted: () => onStreamFailedRef.current(),
  });

  const [moviBuffering, setMoviBuffering] = useState(true);

  const sourceUrl = engine
    ? engineSourceUrl(activeStream, engine)
    : activeStream.url;

  useEffect(() => {
    setMoviBuffering(buffering);
  }, [buffering, engine, sourceUrl]);

  const showStartingOverlay = engine === "movi" ? moviBuffering : buffering;

  if (failed || !engine) {
    return (
      <DirectEngineFailure
        failure={playbackFailureFromReason(
          failureReason ?? "unknown",
          activeStream.name,
        )}
        className={className}
        onRetry={onRetry}
        onNextSource={onNextSource}
        onClose={onStreamFailed}
      />
    );
  }

  return (
    <div className={cn("relative h-full w-full min-h-0", className)}>
      {showStartingOverlay || statusNote ? (
        <div
          className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/40 px-6"
          role="status"
          aria-live="polite"
          aria-label="Loading stream"
        >
          <SymmetricWave className="text-lg text-[#ca4bc1]" />
        </div>
      ) : null}
      {engine === "movi" ? (
        <MoviStreamPlayer
          key={`movi:${sourceUrl}:${playbackAttempt}`}
          src={sourceUrl}
          poster={poster}
          title={title ?? activeStream.name}
          preferredAudioLang={preferredAudioLang}
          streamLabel={activeStream.name}
          progressKey={progressKey}
          onError={handleEngineError}
          onMediaReady={handleEngineReady}
          onBufferingChange={setMoviBuffering}
          onEnded={onEnded}
          className="h-full w-full"
        />
      ) : (
        <VidstackDirectPlayer
          key={`vidstack:${engine}:${sourceUrl}:${playbackAttempt}`}
          stream={activeStream}
          engine={engine}
          title={title}
          poster={poster}
          progressKey={progressKey}
          onError={handleEngineError}
          onMediaReady={handleEngineReady}
          onEnded={onEnded}
        />
      )}
    </div>
  );
}

function DirectUrlPlayback({
  manifest,
  title,
  poster,
  progressKey,
  imdbId,
  isTv,
  className,
  onFatalError,
  onMediaReady,
  onEnded,
}: DirectPlaybackEngineProps) {
  const { engine: userPlayerEngine, isMovi: moviPreview } = usePlayerEngine();
  const engineSelection = useMemo(
    () => ({ userPlayerEngine }),
    [userPlayerEngine],
  );
  const playback = manifest.directPlayback ?? "hls";
  const mediaUrl = manifest.url;
  const fallbackUrl = manifest.fallbackUrl;
  const streamName = manifest.streamName;
  const fileName = manifest.fileName;
  const files = useMemo(
    () => directPlaybackFileQueue(mediaUrl, fallbackUrl, manifest.qualities),
    [fallbackUrl, manifest.qualities, mediaUrl],
  );
  const [fileIndex, setFileIndex] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const activeFileUrl = files[fileIndex] ?? mediaUrl;
  const isPrimaryFile = fileIndex === 0;
  const activeFallback = isPrimaryFile ? fallbackUrl : undefined;
  const activePlayback = directFilePlaybackMode(
    activeFileUrl,
    playback,
    isPrimaryFile,
  );
  const activeFileName = isPrimaryFile ? fileName : undefined;
  const activeStreamName = isPrimaryFile
    ? streamName
    : (manifest.qualities?.find((quality) => quality.url === activeFileUrl)
        ?.label ?? streamName);

  const resolveEngine = useCallback(
    () =>
      selectDirectPlaybackEngine(
        activePlayback,
        activeFallback,
        activeFileUrl,
        activeFileName,
        activeStreamName ?? title,
        undefined,
        activePlayback === "direct" ? true : undefined,
        undefined,
        engineSelection,
      ),
    [
      activeFallback,
      activeFileName,
      activeFileUrl,
      activePlayback,
      activeStreamName,
      engineSelection,
      title,
    ],
  );

  const [engine, setEngine] = useState<DirectEngineKind | null>(() =>
    resolveEngine(),
  );
  const [failed, setFailed] = useState(() => resolveEngine() === null);
  const triedEnginesRef = useRef(new Set<DirectEngineKind>());
  const rollingRef = useRef(false);

  useEffect(() => {
    triedEnginesRef.current = new Set();
  }, [activeFileUrl, attempt]);

  useEffect(() => {
    rollingRef.current = false;
  }, [activeFileUrl, attempt, engine]);

  useEffect(() => {
    const initial = resolveEngine();
    setEngine(initial);
    setFailed(initial === null);
  }, [attempt, resolveEngine]);

  const handleEngineError = useCallback(() => {
    if (rollingRef.current) return;
    rollingRef.current = true;
    if (engine) {
      triedEnginesRef.current.add(engine);
    }
    const next = engine
      ? nextFallbackEngine(
          toDirectStream({
            url: activeFileUrl,
            fallbackUrl: activeFallback,
            playback: activePlayback,
            browserPlayable: activePlayback === "direct" ? true : undefined,
            fileName: activeFileName,
            name: activeStreamName ?? title,
          }),
          engine,
          triedEnginesRef.current,
          engineSelection,
        )
      : null;
    if (next) {
      setFailed(false);
      setEngine(next);
      return;
    }
    if (fileIndex < files.length - 1) {
      setFailed(false);
      setFileIndex((index) => index + 1);
      return;
    }
    setFailed(true);
    onFatalError();
  }, [
    activeFallback,
    activeFileName,
    activeFileUrl,
    activePlayback,
    activeStreamName,
    engine,
    engineSelection,
    fileIndex,
    files.length,
    onFatalError,
    title,
  ]);

  if (failed || !engine) {
    return (
      <DirectEngineFailure
        failure={playbackFailureFromMessage("This stream didn't start.", {
          sourceName: activeStreamName ?? title,
        })}
        className={className}
        onRetry={() => {
          setFileIndex(0);
          setAttempt((value) => value + 1);
          setFailed(false);
        }}
        onNextSource={
          fileIndex < files.length - 1
            ? () => {
                setFailed(false);
                setFileIndex((index) => index + 1);
              }
            : undefined
        }
        onClose={onFatalError}
      />
    );
  }

  const sourceUrl = directEngineSourceUrl(
    activeFileUrl,
    activeFallback,
    engine,
  );
  const streamKind = directEngineStreamKind(engine, sourceUrl);
  const scrapeManifest: PlayableManifest = {
    ...manifest,
    url: sourceUrl,
    kind: streamKind === "mp4" ? "progressive" : "hls",
    qualities: undefined,
    directPlayback: activePlayback,
    fallbackUrl: activeFallback,
    streamName: activeStreamName,
    fileName: activeFileName,
  };

  if (engine === "movi") {
    return (
      <Suspense fallback={null}>
        <MoviStreamPlayer
          key={`${sourceUrl}:${attempt}`}
          src={sourceUrl}
          poster={poster}
          title={title}
          preferredAudioLang={manifest.preferredAudioLang}
          progressKey={progressKey}
          onError={handleEngineError}
          onMediaReady={() => onMediaReady?.(true)}
          onEnded={onEnded}
          className={className}
        />
      </Suspense>
    );
  }

  const scrapeEngineProps = {
    manifest: scrapeManifest,
    title,
    poster,
    progressKey,
    imdbId,
    isTv,
    className,
    autoPlay: true as const,
    onFatalError: handleEngineError,
    onMediaReady,
    onEnded,
  };

  if (moviPreview) {
    return (
      <Suspense fallback={null}>
        <MoviScrapeEngine
          key={`${manifestSessionKey(scrapeManifest, progressKey)}:${attempt}`}
          {...scrapeEngineProps}
        />
      </Suspense>
    );
  }

  return (
    <Suspense fallback={null}>
      <VidstackScrapeEngine
        key={`${manifestSessionKey(scrapeManifest, progressKey)}:${attempt}`}
        {...scrapeEngineProps}
        onStillWaiting={handleEngineError}
      />
    </Suspense>
  );
}

export function DirectPlaybackEngine(props: DirectPlaybackEngineProps) {
  const { manifest } = props;

  if (manifest.directStream) {
    return (
      <DirectOrchestratorPlayback
        key={`${manifest.directStream.hash}:${manifest.directStream.url}`}
        stream={manifest.directStream}
        candidates={manifest.directCandidates}
        title={props.title}
        poster={props.poster}
        progressKey={props.progressKey}
        className={props.className}
        onStreamFailed={props.onFatalError}
        onRetry={props.onRetry}
        onNextSource={props.onNextSource}
        onMediaReady={props.onMediaReady}
        onEnded={props.onEnded}
      />
    );
  }

  return (
    <DirectUrlPlayback
      key={`${manifest.url}:${manifest.directPlayback ?? "hls"}:${manifest.fallbackUrl ?? ""}`}
      {...props}
    />
  );
}
