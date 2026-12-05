import { describe, expect, it, vi } from "vitest";
import Hls, { type ErrorData, type Level } from "hls.js";

import { buildScrapeVodHlsConfig } from "@/lib/scrape/hls-vod-config";
import {
  bufferedAheadSeconds,
  configureScrapeHlsInstance,
  decideScrapeHlsFatalRecovery,
  isScrapeHlsMidstream,
  isUnrecoverableScrapeHlsError,
  fragmentArrivedWithinHalfDuration,
  fragmentLoadMilliseconds,
  nextScrapeHlsLevelAfterError,
  parseVariantPlaylist,
  predictNextRungLoadSeconds,
  upgradeDownloadOverrunsBuffer,
  upgradeFitsPlayback,
  pickNextHigherHlsLevelIndex,
  pickNextLowerHlsLevelIndex,
  pickStartupHlsLevelIndex,
  PLAYING_FRAG_LOADING_MAX_RETRY,
  PLAYING_FRAG_LOADING_TIMEOUT_MS,
  scrapeHlsRecoveryBudget,
  shouldFailoverScrapeHlsFatal,
} from "@/lib/scrape/hls-quality";

const fakeBuffered = (ranges: Array<[number, number]>) => ({
  length: ranges.length,
  start: (index: number) => ranges[index]?.[0] ?? 0,
  end: (index: number) => ranges[index]?.[1] ?? 0,
});

const fatal = (
  overrides: Partial<ErrorData> & Pick<ErrorData, "type">,
): ErrorData =>
  ({
    fatal: true,
    details: "fragLoadError",
    ...overrides,
  }) as ErrorData;

const qualityPlayer = (
  levels: Level[],
  options?: {
    preserveMissingDetails?: boolean;
    loader?: new (
      config: unknown,
    ) => {
      load: (
        context: { url: string },
        config: unknown,
        callbacks: {
          onSuccess: (response: { url: string; data: string }) => void;
          onError?: () => void;
          onTimeout?: () => void;
        },
      ) => void;
      abort: () => void;
      destroy: () => void;
    };
  },
) => {
  if (!options?.preserveMissingDetails) {
    for (const level of levels) {
      if (!level.details) {
        Object.assign(level, { details: { live: false } });
      }
    }
  }
  const listeners = new Map<
    string,
    Array<(event: string, data?: unknown) => void>
  >();
  let currentLevel = -1;
  let loadLevel = -1;
  let nextLevel = -1;
  let manualLevel = -1;
  const media = {
    currentTime: 0,
    buffered: fakeBuffered([[0, 12]]),
  };
  const hls = {
    media,
    levels,
    get manualLevel() {
      return manualLevel;
    },
    get currentLevel() {
      return currentLevel;
    },
    set currentLevel(value: number) {
      currentLevel = value;
      manualLevel = value;
    },
    get loadLevel() {
      return loadLevel;
    },
    set loadLevel(value: number) {
      loadLevel = value;
      manualLevel = value;
    },
    get nextLevel() {
      return nextLevel;
    },
    set nextLevel(value: number) {
      nextLevel = value;
      manualLevel = value;
    },
    config: {
      loader: options?.loader,
      playlistLoadPolicy: {
        default: {
          maxTimeToFirstByteMs: 20_000,
          maxLoadTimeMs: 20_000,
          timeoutRetry: null,
          errorRetry: null,
        },
      },
    },
    on: (event: string, callback: (event: string, data?: unknown) => void) => {
      const list = listeners.get(event) ?? [];
      list.push(callback);
      listeners.set(event, list);
    },
    trigger: vi.fn(),
    startLoad: vi.fn(),
    recoverMediaError: vi.fn(),
  };

  configureScrapeHlsInstance(hls as unknown as Hls);

  return {
    hls,
    media,
    emit(event: string, data?: unknown) {
      for (const callback of listeners.get(event) ?? []) {
        callback(event, data);
      }
    },
    get currentLevel() {
      return currentLevel;
    },
    set currentLevel(value: number) {
      hls.currentLevel = value;
    },
    get loadLevel() {
      return loadLevel;
    },
    get nextLevel() {
      return nextLevel;
    },
  };
};

describe("scrape hls midstream recovery", () => {
  it("measures buffer ahead only inside the active range", () => {
    expect(
      bufferedAheadSeconds({
        currentTime: 12,
        buffered: fakeBuffered([
          [0, 10],
          [11, 40],
        ]),
      }),
    ).toBe(28);

    expect(
      bufferedAheadSeconds({
        currentTime: 10.5,
        buffered: fakeBuffered([
          [0, 10],
          [11, 40],
        ]),
      }),
    ).toBe(0);
  });

  it("treats playhead past 1s or >1s of buffer as midstream", () => {
    expect(
      isScrapeHlsMidstream({
        currentTime: 0,
        buffered: fakeBuffered([]),
      }),
    ).toBe(false);

    expect(
      isScrapeHlsMidstream({
        currentTime: 0.2,
        buffered: fakeBuffered([[0, 0.4]]),
      }),
    ).toBe(false);

    expect(
      isScrapeHlsMidstream({
        currentTime: 0.2,
        buffered: fakeBuffered([[0, 12]]),
      }),
    ).toBe(true);

    expect(
      isScrapeHlsMidstream({
        currentTime: 90,
        buffered: fakeBuffered([]),
      }),
    ).toBe(true);
  });

  it("treats 403/404 and mux errors as unrecoverable", () => {
    expect(
      isUnrecoverableScrapeHlsError(
        fatal({
          type: Hls.ErrorTypes.NETWORK_ERROR,
          response: { code: 403, text: "Forbidden", url: "https://cdn/x" },
        }),
      ),
    ).toBe(true);

    expect(
      isUnrecoverableScrapeHlsError(
        fatal({
          type: Hls.ErrorTypes.NETWORK_ERROR,
          response: { code: 404, text: "Not Found", url: "https://cdn/x" },
        }),
      ),
    ).toBe(true);

    expect(
      isUnrecoverableScrapeHlsError(fatal({ type: Hls.ErrorTypes.MUX_ERROR })),
    ).toBe(true);

    expect(
      isUnrecoverableScrapeHlsError(
        fatal({
          type: Hls.ErrorTypes.NETWORK_ERROR,
          response: { code: 503, text: "Unavailable", url: "https://cdn/x" },
        }),
      ),
    ).toBe(false);
  });

  it("gives a larger retry budget when the buffer can cover a blip", () => {
    expect(scrapeHlsRecoveryBudget(12)).toEqual({ network: 3, media: 2 });
    expect(scrapeHlsRecoveryBudget(4)).toEqual({ network: 2, media: 1 });
    expect(scrapeHlsRecoveryBudget(0.5)).toEqual({ network: 1, media: 1 });
  });

  it("fails fast before the first frame and recovers in place midstream", () => {
    const budget = scrapeHlsRecoveryBudget(20);

    expect(
      decideScrapeHlsFatalRecovery({
        midstream: false,
        unrecoverable: false,
        errorType: Hls.ErrorTypes.NETWORK_ERROR,
        networkRetries: 0,
        mediaRetries: 0,
        budget,
      }),
    ).toBe("fail-fast");

    expect(
      decideScrapeHlsFatalRecovery({
        midstream: true,
        unrecoverable: false,
        errorType: Hls.ErrorTypes.NETWORK_ERROR,
        networkRetries: 0,
        mediaRetries: 0,
        budget,
      }),
    ).toBe("recover-network");

    expect(
      decideScrapeHlsFatalRecovery({
        midstream: true,
        unrecoverable: false,
        errorType: Hls.ErrorTypes.MEDIA_ERROR,
        networkRetries: 0,
        mediaRetries: 0,
        budget,
      }),
    ).toBe("recover-media");

    expect(
      decideScrapeHlsFatalRecovery({
        midstream: true,
        unrecoverable: true,
        errorType: Hls.ErrorTypes.NETWORK_ERROR,
        networkRetries: 0,
        mediaRetries: 0,
        budget,
      }),
    ).toBe("unrecoverable");

    expect(
      decideScrapeHlsFatalRecovery({
        midstream: true,
        unrecoverable: false,
        errorType: Hls.ErrorTypes.NETWORK_ERROR,
        networkRetries: 3,
        mediaRetries: 0,
        budget,
      }),
    ).toBe("exhausted");
  });

  it("does not hop vidstack on the first recoverable midstream fatal", () => {
    expect(
      shouldFailoverScrapeHlsFatal(
        fatal({ type: Hls.ErrorTypes.MEDIA_ERROR }),
        true,
      ),
    ).toBe(false);

    expect(
      shouldFailoverScrapeHlsFatal(
        fatal({ type: Hls.ErrorTypes.MEDIA_ERROR }),
        false,
      ),
    ).toBe(true);

    expect(
      shouldFailoverScrapeHlsFatal(
        fatal({
          type: Hls.ErrorTypes.NETWORK_ERROR,
          response: { code: 404, text: "Not Found", url: "https://cdn/x" },
        }),
        true,
      ),
    ).toBe(true);

    expect(
      shouldFailoverScrapeHlsFatal(
        { fatal: false, type: Hls.ErrorTypes.MEDIA_ERROR } as ErrorData,
        false,
      ),
    ).toBe(false);
  });

  it("drops to the next lower HLS rung before enabling ABR", () => {
    const levels = [
      { height: 480, url: "https://cdn/480p/index.m3u8" },
      { height: 720, url: "https://cdn/720p/index.m3u8" },
      { height: 1080, url: "https://cdn/1080p/index.m3u8" },
    ] as unknown as Level[];

    expect(pickNextLowerHlsLevelIndex(levels, 2)).toBe(1);
    expect(nextScrapeHlsLevelAfterError(levels, 0)).toBe(-1);
    expect(nextScrapeHlsLevelAfterError(levels.slice(0, 1), 0)).toBeNull();
  });

  it("recovers a midstream network fatal without notifying failover", () => {
    const listeners = new Map<
      string,
      Array<(event: string, detail?: ErrorData) => void>
    >();
    const startLoad = vi.fn();
    const recoverMediaError = vi.fn();
    const onRecoveryExhausted = vi.fn();
    const media = {
      currentTime: 42,
      buffered: fakeBuffered([[30, 90]]),
    };

    const hls = {
      media,
      levels: [],
      currentLevel: -1,
      config: {
        fragLoadingTimeOut: 60_000,
        fragLoadingMaxRetry: 6,
      },
      on: (
        event: string,
        callback: (event: string, detail?: ErrorData) => void,
      ) => {
        const list = listeners.get(event) ?? [];
        list.push(callback);
        listeners.set(event, list);
      },
      startLoad,
      recoverMediaError,
    };

    configureScrapeHlsInstance(hls as unknown as Hls, { onRecoveryExhausted });

    const emitError = (detail: ErrorData) => {
      for (const callback of listeners.get(Hls.Events.ERROR) ?? []) {
        callback(Hls.Events.ERROR, detail);
      }
    };

    const first = fatal({ type: Hls.ErrorTypes.NETWORK_ERROR });
    emitError(first);

    expect(first.fatal).toBe(false);
    expect(startLoad).toHaveBeenCalledWith(42);
    expect(recoverMediaError).not.toHaveBeenCalled();
    expect(onRecoveryExhausted).not.toHaveBeenCalled();
  });

  it("does not recover a startup fatal so vidstack can fail fast", () => {
    const listeners = new Map<
      string,
      Array<(event: string, detail?: ErrorData) => void>
    >();
    const startLoad = vi.fn();
    const onRecoveryExhausted = vi.fn();

    const hls = {
      media: {
        currentTime: 0,
        buffered: fakeBuffered([]),
      },
      levels: [],
      currentLevel: -1,
      config: {
        fragLoadingTimeOut: 60_000,
        fragLoadingMaxRetry: 6,
      },
      on: (
        event: string,
        callback: (event: string, detail?: ErrorData) => void,
      ) => {
        const list = listeners.get(event) ?? [];
        list.push(callback);
        listeners.set(event, list);
      },
      startLoad,
      recoverMediaError: vi.fn(),
    };

    configureScrapeHlsInstance(hls as unknown as Hls, { onRecoveryExhausted });

    const detail = fatal({ type: Hls.ErrorTypes.NETWORK_ERROR });
    for (const callback of listeners.get(Hls.Events.ERROR) ?? []) {
      callback(Hls.Events.ERROR, detail);
    }

    expect(detail.fatal).toBe(true);
    expect(startLoad).not.toHaveBeenCalled();
    expect(onRecoveryExhausted).not.toHaveBeenCalled();
  });

  it("hops after the midstream retry budget is spent", () => {
    const listeners = new Map<
      string,
      Array<(event: string, detail?: ErrorData) => void>
    >();
    const startLoad = vi.fn();
    const onRecoveryExhausted = vi.fn();
    const media = {
      currentTime: 8,
      buffered: fakeBuffered([[8, 9]]),
    };

    const hls = {
      media,
      levels: [],
      currentLevel: -1,
      config: {
        fragLoadingTimeOut: 60_000,
        fragLoadingMaxRetry: 6,
      },
      on: (
        event: string,
        callback: (event: string, detail?: ErrorData) => void,
      ) => {
        const list = listeners.get(event) ?? [];
        list.push(callback);
        listeners.set(event, list);
      },
      startLoad,
      recoverMediaError: vi.fn(),
    };

    configureScrapeHlsInstance(hls as unknown as Hls, { onRecoveryExhausted });

    const emitError = () => {
      const detail = fatal({ type: Hls.ErrorTypes.NETWORK_ERROR });
      for (const callback of listeners.get(Hls.Events.ERROR) ?? []) {
        callback(Hls.Events.ERROR, detail);
      }
      return detail;
    };

    const first = emitError();
    expect(first.fatal).toBe(false);
    expect(onRecoveryExhausted).not.toHaveBeenCalled();

    const second = emitError();
    expect(second.fatal).toBe(true);
    expect(onRecoveryExhausted).toHaveBeenCalledTimes(1);
  });

  it("tightens fragment retries after the first successful load without a 15s seek timeout", () => {
    const listeners = new Map<string, Array<() => void>>();
    const hls = {
      media: null,
      levels: [],
      currentLevel: -1,
      config: {
        fragLoadingTimeOut: 60_000,
        fragLoadingMaxRetry: 6,
        fragLoadPolicy: {
          default: {
            maxTimeToFirstByteMs: 60_000,
            maxLoadTimeMs: 60_000,
            timeoutRetry: {
              maxNumRetry: 6,
              retryDelayMs: 0,
              maxRetryDelayMs: 0,
            },
            errorRetry: {
              maxNumRetry: 6,
              retryDelayMs: 1_000,
              maxRetryDelayMs: 8_000,
            },
          },
        },
      },
      on: (event: string, callback: () => void) => {
        const list = listeners.get(event) ?? [];
        list.push(callback);
        listeners.set(event, list);
      },
      startLoad: vi.fn(),
      recoverMediaError: vi.fn(),
    };

    configureScrapeHlsInstance(hls as unknown as Hls);

    for (const callback of listeners.get(Hls.Events.FRAG_LOADED) ?? []) {
      callback();
    }

    expect(hls.config.fragLoadingTimeOut).toBe(PLAYING_FRAG_LOADING_TIMEOUT_MS);
    expect(hls.config.fragLoadingMaxRetry).toBe(PLAYING_FRAG_LOADING_MAX_RETRY);
    expect(hls.config.fragLoadPolicy.default.maxLoadTimeMs).toBe(
      PLAYING_FRAG_LOADING_TIMEOUT_MS,
    );
    expect(hls.config.fragLoadPolicy.default.maxTimeToFirstByteMs).toBe(20_000);
    expect(hls.config.fragLoadPolicy.default.timeoutRetry.maxNumRetry).toBe(
      PLAYING_FRAG_LOADING_MAX_RETRY,
    );
    expect(PLAYING_FRAG_LOADING_TIMEOUT_MS).toBeGreaterThanOrEqual(45_000);
    expect(PLAYING_FRAG_LOADING_MAX_RETRY).toBeLessThanOrEqual(2);
  });

  it("locks the highest rendition instead of climbing from the lowest", () => {
    const levels = [
      { height: 1080, url: "https://cdn.example/1080p/index.m3u8" },
      { height: 360, url: "https://cdn.example/360p/index.m3u8" },
      { height: 720, url: "https://cdn.example/720p/index.m3u8" },
    ] as unknown as Level[];
    expect(pickStartupHlsLevelIndex(levels)).toBe(1);
    expect(pickNextHigherHlsLevelIndex(levels, 1)).toBe(2);
    expect(pickNextHigherHlsLevelIndex(levels, 2)).toBe(0);
    expect(pickNextHigherHlsLevelIndex(levels, 0)).toBeNull();
    expect(fragmentArrivedWithinHalfDuration({ duration: 5 })).toBe(false);
    expect(
      fragmentArrivedWithinHalfDuration({
        duration: 5,
        stats: { loading: { start: 0, end: 0 } },
      }),
    ).toBe(false);
    expect(
      fragmentArrivedWithinHalfDuration({
        duration: 5.005,
        stats: { loading: { start: 100, end: 456 } },
      }),
    ).toBe(true);
    expect(
      fragmentArrivedWithinHalfDuration({
        duration: 5,
        stats: { loading: { start: 100, end: 12_106 } },
      }),
    ).toBe(false);

    const player = qualityPlayer(levels);
    player.emit(Hls.Events.MANIFEST_PARSED);
    expect(player.currentLevel).toBe(0);
    expect(player.loadLevel).toBe(-1);

    player.emit(Hls.Events.FRAG_BUFFERED, {
      frag: { type: "main", sn: "initSegment" },
    });
    player.emit(Hls.Events.FRAG_BUFFERED, {
      frag: {
        type: "main",
        sn: 1,
        level: 0,
        duration: 5,
        stats: { loading: { start: 1_000, end: 1_300 } },
      },
    });
    expect(player.currentLevel).toBe(0);
    expect(player.loadLevel).toBe(-1);
  });

  it("locks the real 720p rung when 1080p is a tiles playlist", () => {
    const levels = [
      { height: 1080, url: "https://cdn.example/tiles.m3u8" },
      { height: 720, url: "https://cdn.example/video_720p.m3u8" },
    ] as unknown as Level[];
    const player = qualityPlayer(levels);
    player.emit(Hls.Events.MANIFEST_PARSED);
    expect(levels.map((level) => level.url)).toEqual([
      "https://cdn.example/video_720p.m3u8",
    ]);
    expect(player.currentLevel).toBe(0);
  });

  it("does not upgrade when the next rung is slower than the buffer can cover", () => {
    const levels = [
      {
        height: 1080,
        bitrate: 8_000_000,
        url: "https://cdn.example/1080p/index.m3u8",
      },
      {
        height: 360,
        bitrate: 800_000,
        url: "https://cdn.example/360p/index.m3u8",
      },
    ] as unknown as Level[];
    expect(
      predictNextRungLoadSeconds({
        loadMs: 400,
        loadedBytes: 50_000,
        durationSec: 5,
        currentHeight: 360,
        nextHeight: 1080,
        nextBitrate: 8_000_000,
      }),
    ).toBeGreaterThan(5);
    expect(
      upgradeFitsPlayback({
        predictedLoadSec: 2,
        durationSec: 5,
        bufferAheadSec: 4,
      }),
    ).toBe(false);

    const player = qualityPlayer(levels);
    player.emit(Hls.Events.MANIFEST_PARSED);
    player.emit(Hls.Events.FRAG_BUFFERED, {
      frag: {
        type: "main",
        sn: 1,
        level: 1,
        duration: 5,
        stats: { loaded: 50_000, loading: { start: 1_000, end: 1_400 } },
      },
    });
    expect(player.loadLevel).toBe(-1);

    player.media.buffered = fakeBuffered([[0, 4]]);
    player.emit(Hls.Events.FRAG_BUFFERED, {
      frag: {
        type: "main",
        sn: 2,
        level: 1,
        duration: 5,
        stats: { loaded: 400_000, loading: { start: 1_000, end: 1_300 } },
      },
    });
    expect(
      fragmentLoadMilliseconds({ stats: { loading: { start: 1, end: 1 } } }),
    ).toBe(null);
    expect(player.loadLevel).toBe(-1);
  });

  it("stays on the highest rung when a fragment is slower than realtime", () => {
    const levels = [
      { height: 1080, url: "https://cdn.example/1080p/index.m3u8" },
      { height: 360, url: "https://cdn.example/360p/index.m3u8" },
      { height: 720, url: "https://cdn.example/720p/index.m3u8" },
    ] as unknown as Level[];
    const player = qualityPlayer(levels);
    const now = vi.spyOn(Date, "now").mockReturnValue(50_000);
    try {
      player.emit(Hls.Events.MANIFEST_PARSED);
      expect(player.currentLevel).toBe(0);

      player.media.currentTime = 9;
      player.emit(Hls.Events.FRAG_LOADED, {
        frag: {
          type: "main",
          sn: 2,
          level: 0,
          duration: 5,
          stats: { loading: { start: 2_000, end: 9_000 } },
        },
      });
      expect(player.currentLevel).toBe(0);
      expect(player.loadLevel).toBe(-1);
      expect(player.hls.startLoad).not.toHaveBeenCalled();
    } finally {
      now.mockRestore();
    }
  });

  it("does not abort the highest rung while a fragment is still loading", () => {
    vi.useFakeTimers();
    try {
      const levels = [
        { height: 1080, url: "https://cdn.example/1080p/index.m3u8" },
        { height: 360, url: "https://cdn.example/360p/index.m3u8" },
        { height: 720, url: "https://cdn.example/720p/index.m3u8" },
      ] as unknown as Level[];
      const player = qualityPlayer(levels);
      player.emit(Hls.Events.MANIFEST_PARSED);
      expect(player.currentLevel).toBe(0);

      player.media.currentTime = 10;
      player.emit(Hls.Events.FRAG_LOADING, {
        frag: {
          type: "main",
          sn: 4,
          level: 0,
          duration: 5,
          stats: {
            loaded: 20_000,
            total: 900_000,
            loading: { start: performance.now() - 1_500 },
          },
        },
      });
      vi.advanceTimersByTime(200);
      expect(player.currentLevel).toBe(0);
      expect(player.loadLevel).toBe(-1);
      expect(player.hls.startLoad).not.toHaveBeenCalled();
      expect(player.hls.trigger).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not climb or step down after a manual quality pick", () => {
    const levels = [
      { height: 1080, url: "https://cdn.example/1080p/index.m3u8" },
      { height: 360, url: "https://cdn.example/360p/index.m3u8" },
    ] as unknown as Level[];
    const player = qualityPlayer(levels);
    const now = vi.spyOn(Date, "now").mockReturnValue(10_000);
    try {
      player.emit(Hls.Events.MANIFEST_PARSED);
      player.currentLevel = 0;
      player.emit(Hls.Events.FRAG_BUFFERED, {
        frag: {
          type: "main",
          sn: 0,
          duration: 5,
          stats: { loading: { start: 1_000, end: 1_200 } },
        },
      });
      expect(player.loadLevel).toBe(-1);

      now.mockReturnValue(16_000);
      player.emit(Hls.Events.ERROR, {
        fatal: false,
        details: "bufferStalledError",
      });
      expect(player.nextLevel).toBe(-1);
      expect(player.hls.startLoad).toHaveBeenCalledTimes(1);
    } finally {
      now.mockRestore();
    }
  });

  it("reloads the highest rung on a stall instead of stepping down", () => {
    const levels = [
      { height: 1080, url: "https://cdn.example/1080p/index.m3u8" },
      { height: 360, url: "https://cdn.example/360p/index.m3u8" },
      { height: 720, url: "https://cdn.example/720p/index.m3u8" },
    ] as unknown as Level[];
    const player = qualityPlayer(levels);
    const now = vi.spyOn(Date, "now").mockReturnValue(20_000);
    try {
      player.emit(Hls.Events.MANIFEST_PARSED);
      expect(player.currentLevel).toBe(0);

      now.mockReturnValue(24_000);
      player.emit(Hls.Events.ERROR, {
        fatal: false,
        details: "bufferStalledError",
      });
      expect(player.currentLevel).toBe(0);
      expect(player.loadLevel).toBe(-1);
      expect(player.hls.startLoad).not.toHaveBeenCalled();

      now.mockReturnValue(26_000);
      player.emit(Hls.Events.ERROR, {
        fatal: false,
        details: "bufferStalledError",
      });
      expect(player.currentLevel).toBe(0);
      expect(player.loadLevel).toBe(-1);
      expect(player.hls.startLoad).toHaveBeenCalledTimes(1);
    } finally {
      now.mockRestore();
    }
  });

  it("gives proxied variant playlists more than the 10s first-byte abort", () => {
    const config = buildScrapeVodHlsConfig();
    expect(
      config.playlistLoadPolicy.default.maxTimeToFirstByteMs,
    ).toBeGreaterThan(10_000);
    expect(config.playlistLoadPolicy.default.maxLoadTimeMs).toBeGreaterThan(
      10_000,
    );
    expect(config.progressive).toBe(true);
    expect(config.testBandwidth).toBe(false);
    expect(config.startFragPrefetch).toBe(true);
    expect(config.fragLoadPolicy.default.maxTimeToFirstByteMs).toBe(20_000);
    expect(config.fragLoadPolicy.default.maxLoadTimeMs).toBe(60_000);
  });

  it("parses a variant playlist and rejects a master playlist", () => {
    const parsed = parseVariantPlaylist(
      "#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:5.0,\nseg0.ts\n#EXT-X-ENDLIST\n",
      "https://cdn.example/720/index.m3u8",
      1,
      null,
    );
    expect(parsed?.fragments.length).toBe(1);
    expect(parsed?.live).toBe(false);
    expect(
      parseVariantPlaylist(
        "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\n720.m3u8\n",
        "https://cdn.example/master.m3u8",
        0,
        null,
      ),
    ).toBeNull();
    expect(
      upgradeDownloadOverrunsBuffer({
        elapsedMs: 1_500,
        loadedBytes: 20_000,
        totalBytes: 900_000,
        bitrate: 0,
        durationSec: 5,
        bufferAheadSec: 2,
      }),
    ).toBe(true);
    expect(
      upgradeDownloadOverrunsBuffer({
        elapsedMs: 1_500,
        loadedBytes: 80_000,
        totalBytes: 400_000,
        bitrate: 3_000_000,
        durationSec: 5,
        bufferAheadSec: 12,
      }),
    ).toBe(false);
    expect(
      upgradeDownloadOverrunsBuffer({
        elapsedMs: 1_500,
        loadedBytes: 1_000,
        totalBytes: 1_800_000,
        bitrate: 3_000_000,
        durationSec: 5,
        bufferAheadSec: 20,
      }),
    ).toBe(false);
    expect(
      upgradeDownloadOverrunsBuffer({
        elapsedMs: 3_000,
        loadedBytes: 80_000,
        totalBytes: 1_800_000,
        bitrate: 3_000_000,
        durationSec: 5,
        bufferAheadSec: 20,
      }),
    ).toBe(false);
  });

  it("does not prefetch a lower rung after locking the highest", () => {
    const levels = [
      { height: 1080, url: "https://cdn.example/1080p/index.m3u8" },
      {
        height: 360,
        url: "https://cdn.example/360p/index.m3u8",
        details: { live: false },
      },
    ] as unknown as Level[];
    const pending: { release: (() => void) | null } = { release: null };
    class DeferredPlaylistLoader {
      load(
        _context: { url: string },
        _config: unknown,
        callbacks: {
          onSuccess: (response: { url: string; data: string }) => void;
        },
      ) {
        pending.release = () =>
          callbacks.onSuccess({
            url: "https://cdn.example/1080p/index.m3u8",
            data: "#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:5.0,\nseg0.ts\n#EXT-X-ENDLIST\n",
          });
      }
      abort() {
        /* empty */
      }
      destroy() {
        /* empty */
      }
    }
    const player = qualityPlayer(levels, {
      preserveMissingDetails: true,
      loader: DeferredPlaylistLoader,
    });
    player.emit(Hls.Events.MANIFEST_PARSED);
    expect(player.currentLevel).toBe(0);
    player.media.buffered = fakeBuffered([[0, 12]]);
    player.emit(Hls.Events.FRAG_BUFFERED, {
      frag: {
        type: "main",
        sn: 1,
        level: 0,
        duration: 5,
        stats: { loading: { start: 1_000, end: 1_300 } },
      },
    });
    expect(player.currentLevel).toBe(0);
    expect(player.loadLevel).toBe(-1);
    expect(pending.release).toBeNull();
    expect(player.hls.startLoad).not.toHaveBeenCalled();
  });
});
