import {
  HLS_FAST_START,
  HLS_FRAG_LOAD_MS,
  HLS_FRAG_TTFB_MS,
  hlsFragLoadPolicy,
} from "@/lib/playback/hls-fast-start";

/**
 * HLS.js settings for proxied VOD.
 * The first fragment is appended while it is still downloading, and hls.js
 * does not spend that fragment on a bandwidth test. A hung socket fails at
 * 20s to first byte; a slow segment that is already sending may run to 60s.
 */
export const SCRAPE_VOD_HLS_CONFIG = {
  enableWorker: true,
  lowLatencyMode: false,
  ...HLS_FAST_START,
  startPosition: 0,
  maxBufferLength: 30,
  maxMaxBufferLength: 90,
  maxBufferHole: 0.5,
  // 0 means ABR may not pick a rung that needs a rebuffer.
  maxStarvationDelay: 0,
  maxLoadingDelay: 2,
  // First guess before a real sample exists. The scrape ladder then pins
  // the smallest rung and climbs on its own.
  abrEwmaDefaultEstimate: 200_000,
  nudgeOffset: 0.1,
  nudgeMaxRetry: 6,
  highBufferWatchdogPeriod: 2,
  fragLoadingTimeOut: HLS_FRAG_LOAD_MS,
  fragLoadingMaxRetry: 2,
  fragLoadPolicy: hlsFragLoadPolicy(HLS_FRAG_TTFB_MS, HLS_FRAG_LOAD_MS, 2),
  levelLoadingMaxRetry: 4,
  manifestLoadingMaxRetry: 4,
  // hls.js 1.6 ignores levelLoadingTimeOut once a load policy exists.
  // The default playlist policy aborts at 10s to first byte. Proxied variant
  // playlists regularly miss that, then the retry starts the wait over.
  playlistLoadPolicy: {
    default: {
      maxTimeToFirstByteMs: 20_000,
      maxLoadTimeMs: 20_000,
      timeoutRetry: {
        maxNumRetry: 1,
        retryDelayMs: 0,
        maxRetryDelayMs: 0,
      },
      errorRetry: {
        maxNumRetry: 2,
        retryDelayMs: 250,
        maxRetryDelayMs: 1_000,
      },
    },
  },
} as const;

export type ScrapeVodHlsConfig = {
  [K in keyof typeof SCRAPE_VOD_HLS_CONFIG]: K extends "startPosition"
    ? number
    : (typeof SCRAPE_VOD_HLS_CONFIG)[K];
};

/**
 * Always load from 0. A non-zero hls.js startPosition seeks before the first
 * frame and leaves proxied VOD stuck in `seeking` (guest resume spinner).
 * Engines seek to the saved time after a frame exists.
 */
export const buildScrapeVodHlsConfig = (): ScrapeVodHlsConfig => ({
  ...SCRAPE_VOD_HLS_CONFIG,
});
