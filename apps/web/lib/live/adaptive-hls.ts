import type { ErrorData } from "hls.js";

import { classicMediaSourceConfig } from "@/lib/live/hevc-fallback";

import {
  HLS_FAST_START,
  hlsFragLoadPolicy,
} from "@/lib/playback/hls-fast-start";

export const LIVE_HLS_BASE_CONFIG = {
  enableWorker: true,
  ...HLS_FAST_START,
  capLevelToPlayerSize: true,
  maxBufferLength: 20,
  maxMaxBufferLength: 40,
  // A live segment that never sends a byte should not retry for two minutes.
  fragLoadPolicy: hlsFragLoadPolicy(12_000, 20_000, 1),
} as const;

const DEGRADING_ERROR_DETAILS = new Set([
  "bufferSeekOverHole",
  "bufferStalledError",
  "bufferNudgeOnStall",
  "fragLoadError",
  "fragGap",
  "fragParsingError",
]);

export const HOLE_ERROR_WINDOW_MS = 20_000;
export const HOLE_ERROR_THRESHOLD = 2;
export const STABLE_PLAYBACK_MS = 90_000;
export const MIN_TOGGLE_INTERVAL_MS = 10_000;

export const isDegradingHlsError = (detail: ErrorData) => {
  if (detail.fatal) {
    return true;
  }

  return detail.details ? DEGRADING_ERROR_DETAILS.has(detail.details) : false;
};

export const shouldDisableLowLatency = (
  detail: ErrorData,
  recentDegradingErrors: number,
) => {
  if (detail.fatal) {
    return true;
  }

  if (!isDegradingHlsError(detail)) {
    return false;
  }

  return recentDegradingErrors >= HOLE_ERROR_THRESHOLD;
};

export const buildLiveHlsConfig = (lowLatencyMode: boolean) =>
  lowLatencyMode
    ? {
        ...LIVE_HLS_BASE_CONFIG,
        ...classicMediaSourceConfig(),
        lowLatencyMode: true,
        // Two segments behind the edge, then play slightly fast to catch it.
        // Farther than seven segments, jump forward instead of staying late.
        liveSyncDurationCount: 2,
        liveMaxLatencyDurationCount: 7,
        maxLiveSyncPlaybackRate: 1.08,
        maxBufferLength: 12,
        maxMaxBufferLength: 24,
      }
    : {
        ...LIVE_HLS_BASE_CONFIG,
        ...classicMediaSourceConfig(),
        lowLatencyMode: false,
        liveSyncDurationCount: 3,
        liveMaxLatencyDurationCount: 10,
        maxLiveSyncPlaybackRate: 1.04,
        maxBufferLength: 20,
        maxMaxBufferLength: 40,
      };
