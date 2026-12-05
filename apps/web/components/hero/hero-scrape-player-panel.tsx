"use client";

import dynamic from "next/dynamic";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { PlaybackErrorBoundary } from "@/components/media/playback-error-boundary";
import { SourcePlaybackStatus } from "@/components/media/controls/source-playback-status";
import { useFeatureFlags } from "@/components/providers/feature-flags-provider";
import type { UseDirectPlaybackReturn } from "@/hooks/use-direct-movie-playback";
import type { UseScrapeReturn } from "@/hooks/use-scrape";
import type { PlayableManifest } from "@tvtvme/playback";
import {
  deriveSourcePlaybackState,
  type SourceView,
} from "@/lib/playback/derive-source-playback-state";
import type { PlaybackStatusAction } from "@/lib/playback/playback-failure";
import { PLAYBACK_STALL_FAILOVER_MS } from "@/lib/playback/playbackStart";
import type { PlaybackProgressKey } from "@/lib/playback/progress-storage";
import {
  toPlayableManifestFromDirect,
  toPlayableManifestFromScrape,
  type ScrapePlaybackPayload,
} from "@/lib/playback/to-playable-manifest";
import { useVisibleStartupTimeout } from "@/lib/playback/use-visible-startup-timeout";
import type { SourceOverlayItem } from "@/lib/scrape/source-overlay";
import { isScrapeServer, type VideoServer } from "@/lib/stores/server-store";
import { cn } from "@/lib/utils";

const PlaybackShell = dynamic(
  () =>
    import("@/components/media/playback-shell").then(
      (module) => module.PlaybackShell,
    ),
  { ssr: false, loading: () => null },
);

type HeroScrapePlayerPanelProps = {
  selectedServer: VideoServer;
  scrapeStatus: UseScrapeReturn["status"];
  scrapeResult: ScrapePlaybackPayload | null;
  playbackManifest?: PlayableManifest | null;
  scrapeError: string | null;
  sourceOverlayItems: SourceOverlayItem[];
  playbackTitle: string;
  progressKey: PlaybackProgressKey | null;
  imdbId: string | null;
  isTv: boolean;
  onSelectEmbedServer: (serverId: string) => void;
  onSelectScrapeProvider?: (providerId: string) => void;
  onRetry?: () => void;
  onNextSource?: () => void;
  /** increments on every episode selection; callbacks from older generations are ignored. */
  playbackGeneration: number;
  onFatalError: (generation: number, started: boolean) => void;
  onPlaybackStallFailover?: (generation: number) => void;
  onDirectPlaybackExhausted?: (generation: number) => void;
  onEnded?: (generation: number) => Promise<boolean>;
  isDirectMode?: boolean;
  directPlayback?: UseDirectPlaybackReturn;
  onMediaReadyChange?: (generation: number, ready: boolean) => void;
  isResolvingEpisode?: boolean;
};

export function HeroScrapePlayerPanel({
  selectedServer,
  scrapeStatus,
  scrapeResult,
  playbackManifest,
  scrapeError,
  sourceOverlayItems,
  playbackTitle,
  progressKey,
  imdbId,
  isTv,
  onSelectEmbedServer,
  onSelectScrapeProvider,
  onRetry,
  onNextSource,
  playbackGeneration,
  onFatalError,
  onPlaybackStallFailover,
  onDirectPlaybackExhausted,
  onEnded,
  isDirectMode = false,
  directPlayback,
  onMediaReadyChange,
  isResolvingEpisode = false,
}: HeroScrapePlayerPanelProps) {
  const { maintenanceMode } = useFeatureFlags();
  const [mediaReady, setMediaReady] = useState(false);
  const [stillWaiting, setStillWaiting] = useState(false);
  const [resumeNonce, setResumeNonce] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);
  const elapsedOriginRef = useRef(Date.now());

  const resolvedManifest = useMemo((): PlayableManifest | null => {
    if (playbackManifest) {
      return playbackManifest;
    }

    if (isDirectMode && directPlayback?.activeStream) {
      return toPlayableManifestFromDirect(
        directPlayback.activeStream,
        directPlayback.rankedStreams,
      );
    }

    if (scrapeResult) {
      return toPlayableManifestFromScrape(
        {
          providerId: scrapeResult.providerId,
          providerName: scrapeResult.providerName,
          playUrl: scrapeResult.playUrl,
          streamKind: scrapeResult.streamKind,
          referer: scrapeResult.referer,
          qualities: scrapeResult.qualities,
          subtitles: scrapeResult.subtitles,
          audioVersions: scrapeResult.audioVersions,
          defaultAudioLang: scrapeResult.defaultAudioLang,
          defaultHardSubLang: scrapeResult.defaultHardSubLang,
          preferredAudioLang: scrapeResult.preferredAudioLang,
          directPlayback: scrapeResult.directPlayback,
          directFallbackUrl: scrapeResult.directFallbackUrl,
          directStreamName: scrapeResult.directStreamName,
          directFileName: scrapeResult.directFileName,
        },
        progressKey ?? undefined,
      );
    }

    return null;
  }, [
    directPlayback?.activeStream,
    directPlayback?.rankedStreams,
    isDirectMode,
    playbackManifest,
    progressKey,
    scrapeResult,
  ]);

  const playbackSessionKey = `${playbackGeneration}:${resolvedManifest?.id ?? "idle"}`;
  const [trackedSessionKey, setTrackedSessionKey] =
    useState(playbackSessionKey);
  if (trackedSessionKey !== playbackSessionKey) {
    elapsedOriginRef.current = Date.now();
    setTrackedSessionKey(playbackSessionKey);
    setMediaReady(false);
    setStillWaiting(false);
    setElapsedMs(0);
  }

  const onMediaReadyChangeRef = useRef(onMediaReadyChange);
  const playbackGenerationRef = useRef(playbackGeneration);
  const mediaReadyRef = useRef(mediaReady);
  const playerContainerRef = useRef<HTMLDivElement>(null);
  onMediaReadyChangeRef.current = onMediaReadyChange;
  playbackGenerationRef.current = playbackGeneration;
  mediaReadyRef.current = mediaReady;

  useEffect(() => {
    onMediaReadyChangeRef.current?.(playbackGenerationRef.current, false);
  }, [playbackSessionKey]);

  const directHasPlayer = Boolean(
    isDirectMode &&
      directPlayback &&
      (directPlayback.status === "playing" ||
        directPlayback.status === "loading") &&
      directPlayback.activeStream &&
      progressKey &&
      resolvedManifest,
  );

  const scrapeHasPlayer = Boolean(
    !isDirectMode &&
      resolvedManifest &&
      progressKey &&
      (scrapeStatus === "playing" || scrapeStatus === "scraping"),
  );

  const hasActivePlayer = directHasPlayer || scrapeHasPlayer;
  const clockActive =
    !mediaReady &&
    (stillWaiting ||
      isResolvingEpisode ||
      scrapeStatus === "scraping" ||
      scrapeStatus === "idle" ||
      directPlayback?.status === "loading" ||
      directPlayback?.status === "idle");

  useEffect(() => {
    if (!clockActive) {
      return undefined;
    }
    const timer = window.setInterval(() => {
      setElapsedMs(Date.now() - elapsedOriginRef.current);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [clockActive]);

  const sources = useMemo((): SourceView[] => {
    if (!resolvedManifest?.url) {
      return sourceOverlayItems;
    }
    const providerId = resolvedManifest.providerId;
    return sourceOverlayItems.map((source) =>
      source.id === providerId
        ? { ...source, url: resolvedManifest.url }
        : source,
    );
  }, [resolvedManifest, sourceOverlayItems]);

  const boundSource = useMemo((): SourceView | null => {
    if (!resolvedManifest) {
      return null;
    }
    const match = sources.find(
      (source) => source.id === resolvedManifest.providerId,
    );
    if (match) {
      return { ...match, url: resolvedManifest.url };
    }
    return {
      id: resolvedManifest.providerId || resolvedManifest.id,
      name:
        resolvedManifest.providerLabel ||
        directPlayback?.activeStream?.name ||
        "Source",
      kind: "scrape",
      status: "success",
      url: resolvedManifest.url,
    };
  }, [directPlayback?.activeStream?.name, resolvedManifest, sources]);

  const playbackState = deriveSourcePlaybackState({
    isDirectMode,
    scrapeStatus,
    directStatus: directPlayback?.status,
    hasManifest: Boolean(resolvedManifest),
    mediaReady,
    isResolvingEpisode,
    stillWaiting,
    elapsedMs,
    sources,
    error: isDirectMode ? (directPlayback?.error ?? scrapeError) : scrapeError,
    boundSource,
  });
  const showStatus = playbackState != null && playbackState.phase !== "success";

  const handleMediaReady = useCallback(() => {
    if (playbackGenerationRef.current !== playbackGeneration) {
      return;
    }
    setMediaReady(true);
    setStillWaiting(false);
    directPlayback?.settlePlayback();
    onMediaReadyChange?.(playbackGeneration, true);
  }, [directPlayback, onMediaReadyChange, playbackGeneration]);

  const handlePlaybackFatalError = useCallback(() => {
    if (isDirectMode && onDirectPlaybackExhausted) {
      onDirectPlaybackExhausted(playbackGeneration);
      return;
    }
    onFatalError(playbackGeneration, mediaReadyRef.current);
  }, [
    isDirectMode,
    onDirectPlaybackExhausted,
    onFatalError,
    playbackGeneration,
  ]);

  const handleStillWaiting = useCallback(() => {
    if (playbackGenerationRef.current !== playbackGeneration) {
      return;
    }
    if (mediaReadyRef.current) {
      return;
    }
    setStillWaiting(true);
  }, [playbackGeneration]);

  const handleResumePlayback = useCallback(() => {
    setStillWaiting(false);
    setResumeNonce((nonce) => nonce + 1);
  }, []);

  const handlePlaybackStallFailover = useCallback(() => {
    onPlaybackStallFailover?.(playbackGeneration);
  }, [onPlaybackStallFailover, playbackGeneration]);

  useVisibleStartupTimeout({
    resetKey: playbackSessionKey,
    enabled:
      isScrapeServer(selectedServer) &&
      scrapeHasPlayer &&
      resolvedManifest?.providerId === "direct" &&
      Boolean(onPlaybackStallFailover) &&
      sources.some(
        (source) => source.kind === "scrape" && source.id !== "direct",
      ),
    timeoutMs: PLAYBACK_STALL_FAILOVER_MS,
    isReady: () => mediaReadyRef.current,
    onTimeout: handlePlaybackStallFailover,
  });

  const handlePlaybackEnded = useCallback(
    () => onEnded?.(playbackGeneration) ?? Promise.resolve(false),
    [onEnded, playbackGeneration],
  );

  const handleStatusAction = useCallback(
    (action: PlaybackStatusAction) => {
      switch (action.id) {
        case "retry":
          onRetry?.();
          return;
        case "next-source":
          onNextSource?.();
          return;
        case "iframe":
          if (action.serverId) {
            onSelectEmbedServer(action.serverId);
          }
          return;
        case "change-source":
          if (action.serverId) {
            onSelectScrapeProvider?.(action.serverId);
          }
          return;
        case "resume-scraping":
          handleResumePlayback();
          return;
        case "close":
          handlePlaybackFatalError();
          return;
        default: {
          const exhaustive: never = action.id;
          return exhaustive;
        }
      }
    },
    [
      handlePlaybackFatalError,
      handleResumePlayback,
      onNextSource,
      onRetry,
      onSelectEmbedServer,
      onSelectScrapeProvider,
    ],
  );

  if (!isScrapeServer(selectedServer)) {
    return null;
  }

  const maintenanceBanner = maintenanceMode ? (
    <div className="absolute inset-x-0 top-0 z-50 border-b border-amber-500/30 bg-amber-500/15 px-4 py-2 text-center text-sm text-amber-100 backdrop-blur-sm">
      Playback is temporarily unavailable while maintenance is in progress.
    </div>
  ) : null;

  return (
    <div
      className={cn(
        "relative h-full w-full",
        showStatus &&
          "[&_[data-playback-chrome]]:pointer-events-none [&_[data-playback-chrome]]:invisible",
      )}
    >
      {maintenanceBanner}
      {hasActivePlayer && resolvedManifest && progressKey ? (
        <div
          key={`player-${playbackGeneration}`}
          ref={playerContainerRef}
          className={cn(
            "h-full w-full overflow-visible",
            // opacity 0 fails Vidstack's one-shot checkVisibility, so the
            // clock and seek bar never subscribe and stay at 0:00. Fade only
            // the picture — the ambient glow sits outside that frame.
            !mediaReady && "[&_.nyumat-player-frame]:opacity-[0.001]",
          )}
          style={{
            pointerEvents: mediaReady && !showStatus ? "auto" : "none",
          }}
        >
          <PlaybackErrorBoundary
            onClose={handlePlaybackFatalError}
            onRetry={onRetry}
          >
            <PlaybackShell
              manifest={resolvedManifest}
              title={playbackTitle}
              poster={null}
              progressKey={progressKey}
              imdbId={imdbId}
              isTv={isTv}
              className="h-full w-full"
              onFatalError={handlePlaybackFatalError}
              onMediaReady={handleMediaReady}
              onStillWaiting={handleStillWaiting}
              resumeNonce={resumeNonce}
              onRetry={onRetry}
              onNextSource={onNextSource}
              onPlaybackStallFailover={
                onPlaybackStallFailover
                  ? handlePlaybackStallFailover
                  : undefined
              }
              onEnded={isTv && onEnded ? handlePlaybackEnded : undefined}
            />
          </PlaybackErrorBoundary>
        </div>
      ) : null}

      {showStatus && playbackState ? (
        <SourcePlaybackStatus
          state={playbackState}
          canNextSource={Boolean(onNextSource)}
          canClose
          onAction={handleStatusAction}
        />
      ) : null}
    </div>
  );
}

export function HeroEmbedPlayerPanel({
  videoSrc,
  iframeKey,
}: {
  videoSrc: string;
  iframeKey: string;
}) {
  if (!videoSrc) {
    return (
      <div className="flex h-full w-full items-center justify-center rounded-[1.35rem] bg-transparent text-sm text-muted-foreground">
        Loading stream...
      </div>
    );
  }

  return (
    <iframe
      key={iframeKey}
      src={videoSrc}
      className="absolute inset-0 h-full w-full rounded-[1.15rem] bg-black"
      allow="autoplay; encrypted-media; picture-in-picture"
      allowFullScreen
    />
  );
}

export function HeroPlaybackShell({ children }: { children: ReactNode }) {
  return (
    <div className="relative h-full w-full overflow-visible">{children}</div>
  );
}
