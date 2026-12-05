import Hls from "hls.js";
import { isDirectProgressiveTranscodePath } from "@tvtvme/playback";

import { HLS_FAST_START } from "@/lib/playback/hls-fast-start";
import { extractScrapePlaybackRefreshFromPlayUrl } from "@/lib/scrape/playback";

export type VidstackStartGuardEngine = "vidstack-hls" | "vidstack-direct";

export function shouldEnforceVidstackStartAtZero(
  engine: VidstackStartGuardEngine,
  sourceUrl: string,
  resumeTime = 0,
): boolean {
  if (resumeTime > 0) {
    return false;
  }
  if (engine === "vidstack-hls") {
    return true;
  }
  return isDirectProgressiveTranscodePath(sourceUrl);
}

export function hlsStartPosition(resumeTime: number): number {
  return resumeTime > 0 ? resumeTime : 0;
}

export const START_DRIFT_TOLERANCE_SEC = 2;

/** Try a warmed sibling source if the winner has not decoded a frame yet. */
export const PLAYBACK_STALL_FAILOVER_MS = 8_000;

/**
 * Direct-mode stall window. Transcodes warm up server-side before the first
 * segment exists, so direct streams get more headroom than proxy scrapes —
 * but still bounded (previously direct mode had no stall failover at all and
 * a dead winner spun forever).
 */
export const DIRECT_STALL_FAILOVER_MS = 20_000;

/** How long to wait for first frame before failing over to another source. */
export const PLAYBACK_START_TIMEOUT_MS = 15_000;

/** Transcode warm-up needs the old window; on-demand transmuxing can take a while. */
export const TRANSCODE_START_TIMEOUT_MS = 45_000;

/** Re-scrape the same provider only when the play URL carries a session refresh token. */
export const shouldReScrapeSameProviderOnPlaybackError = (
  playUrl: string,
): boolean => extractScrapePlaybackRefreshFromPlayUrl(playUrl) !== undefined;

export const VIDSTACK_START_TIMEOUT_MS = 30_000;

/** Scrape status error when a bound stream never starts. Distinct from "no source". */
export const SCRAPE_START_FAILURE_MESSAGE = "This stream didn't start.";

/**
 * Cancel pending startup play requests before retrying on foreground entry.
 * Established playback and deliberate user pauses are left alone.
 */
export function restartPlaybackAfterHidden(options: {
  visibilityState: string;
  hasStarted: boolean;
  isReady: boolean;
  pause: () => void;
  start: () => void;
}): boolean {
  if (
    options.visibilityState !== "visible" ||
    options.hasStarted ||
    options.isReady
  ) {
    return false;
  }

  try {
    options.pause();
  } catch {
    // pause() is what rejects the stuck promise; still try a new play().
  }
  options.start();
  return true;
}

/** Cached sources get one fresh lookup first. Other unstarted fatals surface. */
export function shouldSurfaceUnstartedPlaybackFailure(
  started: boolean,
  recovered: boolean,
): boolean {
  return !started && !recovered;
}

export function vidstackScrapeStartTimeoutMs(sourceUrl: string): number {
  if (sourceUrl.includes("/transcode/")) {
    return TRANSCODE_START_TIMEOUT_MS;
  }
  return VIDSTACK_START_TIMEOUT_MS;
}

export const HLS_START_AT_ZERO_CONFIG = {
  startPosition: 0,
  liveSyncMode: "buffered" as const,
  liveSyncDurationCount: 1,
};

/**
 * Software transcodes do not send playlist bytes until the first segment
 * exists. hls.js 1.6 reads manifestLoadPolicy / playlistLoadPolicy
 * (10s to first byte, 20s total) and ignores manifestLoadingTimeOut after
 * the instance is constructed.
 */
export const TRANSCODE_HLS_PLAYLIST_TIMEOUT_MS = 180_000;
export const TRANSCODE_HLS_FRAGMENT_TIMEOUT_MS = 120_000;

type HlsRetryConfig = {
  maxNumRetry: number;
  retryDelayMs: number;
  maxRetryDelayMs: number;
};

type HlsLoadPolicy = {
  default: {
    maxTimeToFirstByteMs: number;
    maxLoadTimeMs: number;
    timeoutRetry: HlsRetryConfig | null;
    errorRetry: HlsRetryConfig | null;
  };
};

export type TranscodeHlsPlayerConfig = typeof HLS_FAST_START & {
  startPosition: number;
  liveSyncMode: "buffered";
  liveSyncDurationCount: number;
  manifestLoadingTimeOut: number;
  manifestLoadingMaxRetry: number;
  manifestLoadingRetryDelay: number;
  levelLoadingTimeOut: number;
  levelLoadingMaxRetry: number;
  levelLoadingRetryDelay: number;
  fragLoadingTimeOut: number;
  fragLoadingMaxRetry: number;
  fragLoadingRetryDelay: number;
  manifestLoadPolicy: HlsLoadPolicy;
  playlistLoadPolicy: HlsLoadPolicy;
  fragLoadPolicy: HlsLoadPolicy;
};

const hlsRetry = (
  maxNumRetry: number,
  retryDelayMs: number,
): HlsRetryConfig => ({
  maxNumRetry,
  retryDelayMs,
  maxRetryDelayMs: Math.max(retryDelayMs, 4_000),
});

const hlsLoadPolicy = (
  timeoutMs: number,
  maxNumRetry: number,
): HlsLoadPolicy => ({
  default: {
    maxTimeToFirstByteMs: timeoutMs,
    maxLoadTimeMs: timeoutMs,
    timeoutRetry: hlsRetry(maxNumRetry, 500),
    errorRetry: hlsRetry(maxNumRetry, 500),
  },
});

export function transcodeHlsPlayerConfig(): TranscodeHlsPlayerConfig {
  const playlistTimeoutMs = TRANSCODE_HLS_PLAYLIST_TIMEOUT_MS;
  const fragmentTimeoutMs = TRANSCODE_HLS_FRAGMENT_TIMEOUT_MS;
  return {
    ...HLS_FAST_START,
    ...HLS_START_AT_ZERO_CONFIG,
    startPosition: 0,
    manifestLoadingTimeOut: playlistTimeoutMs,
    manifestLoadingMaxRetry: 2,
    manifestLoadingRetryDelay: 500,
    levelLoadingTimeOut: playlistTimeoutMs,
    levelLoadingMaxRetry: 2,
    levelLoadingRetryDelay: 500,
    fragLoadingTimeOut: fragmentTimeoutMs,
    fragLoadingMaxRetry: 4,
    fragLoadingRetryDelay: 1_000,
    manifestLoadPolicy: hlsLoadPolicy(playlistTimeoutMs, 2),
    playlistLoadPolicy: hlsLoadPolicy(playlistTimeoutMs, 2),
    fragLoadPolicy: hlsLoadPolicy(fragmentTimeoutMs, 4),
  };
}

export function applyTranscodeHlsRuntimeConfig(config: {
  manifestLoadingTimeOut: number;
  manifestLoadingMaxRetry: number;
  manifestLoadingRetryDelay: number;
  levelLoadingTimeOut: number;
  levelLoadingMaxRetry: number;
  levelLoadingRetryDelay: number;
  fragLoadingTimeOut: number;
  fragLoadingMaxRetry: number;
  fragLoadingRetryDelay: number;
  manifestLoadPolicy: HlsLoadPolicy;
  playlistLoadPolicy: HlsLoadPolicy;
  fragLoadPolicy: HlsLoadPolicy;
  testBandwidth?: boolean;
  startFragPrefetch?: boolean;
}): void {
  const next = transcodeHlsPlayerConfig();
  config.manifestLoadingTimeOut = next.manifestLoadingTimeOut;
  config.manifestLoadingMaxRetry = next.manifestLoadingMaxRetry;
  config.manifestLoadingRetryDelay = next.manifestLoadingRetryDelay;
  config.levelLoadingTimeOut = next.levelLoadingTimeOut;
  config.levelLoadingMaxRetry = next.levelLoadingMaxRetry;
  config.levelLoadingRetryDelay = next.levelLoadingRetryDelay;
  config.fragLoadingTimeOut = next.fragLoadingTimeOut;
  config.fragLoadingMaxRetry = next.fragLoadingMaxRetry;
  config.fragLoadingRetryDelay = next.fragLoadingRetryDelay;
  config.manifestLoadPolicy = next.manifestLoadPolicy;
  config.playlistLoadPolicy = next.playlistLoadPolicy;
  config.fragLoadPolicy = next.fragLoadPolicy;
  config.testBandwidth = false;
  config.startFragPrefetch = true;
}

export function isStartPositionDrifted(currentTime: number): boolean {
  return (
    Number.isFinite(currentTime) && currentTime > START_DRIFT_TOLERANCE_SEC
  );
}

export function canReportPlaybackReady(currentTime: number): boolean {
  if (!Number.isFinite(currentTime)) {
    return false;
  }
  return !isStartPositionDrifted(currentTime);
}

export type PlaybackAutoStartDecision = "already-playing" | "start" | "skip";

export const decidePlaybackAutoStart = (options: {
  autoPlay: boolean;
  hasStarted: boolean;
  isCurrentlyPlaying: boolean;
}): PlaybackAutoStartDecision => {
  if (!options.autoPlay) {
    return "skip";
  }
  if (options.isCurrentlyPlaying) {
    return "already-playing";
  }
  if (options.hasStarted) {
    return "skip";
  }
  return "start";
};

export interface SeekableCurrentTime {
  currentTime?: number;
}

export function seekMediaToStart(media: SeekableCurrentTime): boolean {
  const currentTime = media.currentTime;
  if (typeof currentTime !== "number" || !Number.isFinite(currentTime)) {
    return true;
  }
  if (!isStartPositionDrifted(currentTime)) {
    return true;
  }
  try {
    media.currentTime = 0;
  } catch {
    return false;
  }
  return true;
}

export function ensurePlaybackAtStart(media: SeekableCurrentTime): boolean {
  return seekMediaToStart(media);
}

export function bindHlsStartPosition(
  hls: Hls,
  getMedia: () => HTMLMediaElement | null,
  startAt = 0,
): () => void {
  let enforced = false;
  const enforceStart = () => {
    if (enforced) {
      return;
    }
    enforced = true;
    hls.startLoad(startAt);
    const media = getMedia();
    if (!media) {
      return;
    }
    if (startAt > 0) {
      try {
        media.currentTime = startAt;
      } catch {
        return;
      }
      return;
    }
    seekMediaToStart(media);
  };

  hls.on(Hls.Events.MANIFEST_PARSED, enforceStart);

  return () => {
    hls.off(Hls.Events.MANIFEST_PARSED, enforceStart);
  };
}

export function bindHlsStartAtZero(
  hls: Hls,
  getMedia: () => HTMLMediaElement | null,
): () => void {
  return bindHlsStartPosition(hls, getMedia, 0);
}
