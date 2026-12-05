import { describe, expect, it } from "vitest";

import {
  applyTranscodeHlsRuntimeConfig,
  decidePlaybackAutoStart,
  hlsStartPosition,
  PLAYBACK_START_TIMEOUT_MS,
  restartPlaybackAfterHidden,
  SCRAPE_START_FAILURE_MESSAGE,
  shouldEnforceVidstackStartAtZero,
  shouldSurfaceUnstartedPlaybackFailure,
  TRANSCODE_HLS_FRAGMENT_TIMEOUT_MS,
  TRANSCODE_HLS_PLAYLIST_TIMEOUT_MS,
  TRANSCODE_START_TIMEOUT_MS,
  transcodeHlsPlayerConfig,
  VIDSTACK_START_TIMEOUT_MS,
  vidstackScrapeStartTimeoutMs,
} from "@/lib/playback/playbackStart";

describe("PLAYBACK_START_TIMEOUT_MS", () => {
  it("is a positive fallback window for stalled players", () => {
    expect(PLAYBACK_START_TIMEOUT_MS).toBeGreaterThan(10_000);
  });
});

describe("vidstackScrapeStartTimeoutMs", () => {
  it("fails scrape HLS after 30s if metadata never arrives", () => {
    expect(VIDSTACK_START_TIMEOUT_MS).toBe(30_000);
    expect(
      vidstackScrapeStartTimeoutMs("https://cdn.example/master.m3u8"),
    ).toBe(30_000);
  });

  it("keeps a longer window for transcode playlists", () => {
    expect(TRANSCODE_START_TIMEOUT_MS).toBe(45_000);
    expect(
      vidstackScrapeStartTimeoutMs("/api/direct/transcode/playlist?u=x"),
    ).toBe(TRANSCODE_START_TIMEOUT_MS);
  });
});

describe("transcodeHlsPlayerConfig", () => {
  it("raises the hls.js 1.6 load policies past the default 10s first byte", () => {
    const config = transcodeHlsPlayerConfig();
    expect(TRANSCODE_HLS_PLAYLIST_TIMEOUT_MS).toBe(180_000);
    expect(TRANSCODE_HLS_FRAGMENT_TIMEOUT_MS).toBe(120_000);
    expect(config.manifestLoadPolicy.default.maxTimeToFirstByteMs).toBe(
      180_000,
    );
    expect(config.manifestLoadPolicy.default.maxLoadTimeMs).toBe(180_000);
    expect(config.playlistLoadPolicy.default.maxTimeToFirstByteMs).toBe(
      180_000,
    );
    expect(config.playlistLoadPolicy.default.maxLoadTimeMs).toBe(180_000);
    expect(config.fragLoadPolicy.default.maxTimeToFirstByteMs).toBe(120_000);
    expect(config.fragLoadPolicy.default.maxLoadTimeMs).toBe(120_000);
    expect(config.progressive).toBe(true);
    expect(config.testBandwidth).toBe(false);
    expect(config.startFragPrefetch).toBe(true);
  });

  it("copies those policies onto an existing instance config", () => {
    const config = transcodeHlsPlayerConfig();
    config.manifestLoadPolicy.default.maxLoadTimeMs = 20_000;
    config.playlistLoadPolicy.default.maxTimeToFirstByteMs = 10_000;
    applyTranscodeHlsRuntimeConfig(config);
    expect(config.manifestLoadPolicy.default.maxLoadTimeMs).toBe(180_000);
    expect(config.playlistLoadPolicy.default.maxTimeToFirstByteMs).toBe(
      180_000,
    );
  });
});

describe("shouldEnforceVidstackStartAtZero", () => {
  it("enforces start-at-zero for HLS when there is no resume time", () => {
    expect(
      shouldEnforceVidstackStartAtZero(
        "vidstack-hls",
        "/api/direct/transcode/playlist?u=x",
      ),
    ).toBe(true);
  });

  it("skips start-at-zero when a resume position exists", () => {
    expect(
      shouldEnforceVidstackStartAtZero(
        "vidstack-hls",
        "/api/direct/transcode/playlist?u=x",
        900,
      ),
    ).toBe(false);
    expect(
      shouldEnforceVidstackStartAtZero(
        "vidstack-direct",
        "/api/direct/transcode/file?u=x",
        120,
      ),
    ).toBe(false);
  });
});

describe("hlsStartPosition", () => {
  it("returns zero without saved progress and the resume time otherwise", () => {
    expect(hlsStartPosition(0)).toBe(0);
    expect(hlsStartPosition(-1)).toBe(0);
    expect(hlsStartPosition(900)).toBe(900);
  });
});

describe("decidePlaybackAutoStart", () => {
  it("starts only before the first successful play", () => {
    expect(
      decidePlaybackAutoStart({
        autoPlay: true,
        hasStarted: false,
        isCurrentlyPlaying: false,
      }),
    ).toBe("start");
  });

  it("does not restart after the user pauses", () => {
    expect(
      decidePlaybackAutoStart({
        autoPlay: true,
        hasStarted: true,
        isCurrentlyPlaying: false,
      }),
    ).toBe("skip");
  });

  it("marks an already-playing video instead of calling play again", () => {
    expect(
      decidePlaybackAutoStart({
        autoPlay: true,
        hasStarted: false,
        isCurrentlyPlaying: true,
      }),
    ).toBe("already-playing");
  });
});

describe("restartPlaybackAfterHidden", () => {
  it("pauses before starting again when the page returns during startup", () => {
    const order: string[] = [];
    expect(
      restartPlaybackAfterHidden({
        visibilityState: "visible",
        hasStarted: false,
        isReady: false,
        pause: () => order.push("pause"),
        start: () => order.push("start"),
      }),
    ).toBe(true);
    expect(order).toEqual(["pause", "start"]);
  });

  it("leaves a stream that already started", () => {
    const pause = () => {
      throw new Error("pause");
    };
    const start = () => {
      throw new Error("start");
    };
    expect(
      restartPlaybackAfterHidden({
        visibilityState: "visible",
        hasStarted: true,
        isReady: false,
        pause,
        start,
      }),
    ).toBe(false);
  });

  it("does nothing while the page is still hidden", () => {
    const pause = () => {
      throw new Error("pause");
    };
    expect(
      restartPlaybackAfterHidden({
        visibilityState: "hidden",
        hasStarted: false,
        isReady: false,
        pause,
        start: pause,
      }),
    ).toBe(false);
  });

  it("still starts when pause throws", () => {
    const order: string[] = [];
    expect(
      restartPlaybackAfterHidden({
        visibilityState: "visible",
        hasStarted: false,
        isReady: false,
        pause: () => {
          order.push("pause");
          throw new Error("pause failed");
        },
        start: () => order.push("start"),
      }),
    ).toBe(true);
    expect(order).toEqual(["pause", "start"]);
  });
});

describe("shouldSurfaceUnstartedPlaybackFailure", () => {
  it("keeps the one cached retry, then surfaces the start failure", () => {
    expect(shouldSurfaceUnstartedPlaybackFailure(false, true)).toBe(false);
    expect(shouldSurfaceUnstartedPlaybackFailure(false, false)).toBe(true);
    expect(shouldSurfaceUnstartedPlaybackFailure(true, false)).toBe(false);
    expect(SCRAPE_START_FAILURE_MESSAGE).not.toMatch(/no playable source/i);
  });
});
