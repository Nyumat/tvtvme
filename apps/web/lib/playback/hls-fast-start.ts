/**
 * Shared hls.js flags that shorten time-to-first-frame.
 *
 * `progressive` has to be set before `new Hls()`. The constructor is what
 * switches the loader to FetchLoader and appends fragment bytes as they
 * arrive. Setting it later does not turn streaming on.
 *
 * `testBandwidth` otherwise downloads the first fragment and throws it away
 * before playback starts.
 */
export const HLS_FAST_START = {
  progressive: true,
  startFragPrefetch: true,
  testBandwidth: false,
  backBufferLength: 30,
  detectStallWithCurrentTimeMs: 750,
} as const;

/** First byte of a proxied segment. A silent socket should not sit for 60s. */
export const HLS_FRAG_TTFB_MS = 20_000;

export const HLS_FRAG_LOAD_MS = 60_000;

export const hlsFragLoadPolicy = (
  maxTimeToFirstByteMs: number,
  maxLoadTimeMs: number,
  maxNumRetry: number,
) => ({
  default: {
    maxTimeToFirstByteMs,
    maxLoadTimeMs,
    timeoutRetry: {
      maxNumRetry,
      retryDelayMs: 0,
      maxRetryDelayMs: 0,
    },
    errorRetry: {
      maxNumRetry,
      retryDelayMs: 250,
      maxRetryDelayMs: 1_000,
    },
  },
});
