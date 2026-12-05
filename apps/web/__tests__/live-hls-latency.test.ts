import { describe, expect, it } from "vitest";

import { buildLiveHlsConfig } from "@/lib/live/adaptive-hls";
import { SCRAPE_VOD_DASH_CONFIG } from "@/lib/scrape/dash-vod-config";

describe("buildLiveHlsConfig", () => {
  it("starts near the live edge and catches up while low latency is on", () => {
    const config = buildLiveHlsConfig(true);

    expect(config.progressive).toBe(true);
    expect(config.testBandwidth).toBe(false);
    expect(config.startFragPrefetch).toBe(true);
    expect(config.lowLatencyMode).toBe(true);
    expect(config.liveSyncDurationCount).toBe(2);
    expect(config.liveMaxLatencyDurationCount).toBeGreaterThan(
      config.liveSyncDurationCount,
    );
    expect(config.maxLiveSyncPlaybackRate).toBeGreaterThan(1);
    expect(config.maxBufferLength).toBeLessThan(24);
    expect(config.fragLoadPolicy.default.maxTimeToFirstByteMs).toBeLessThan(
      20_000,
    );
    expect(config.fragLoadPolicy.default.maxLoadTimeMs).toBeLessThan(60_000);
  });

  it("keeps a wider sync window after low latency is disabled", () => {
    const config = buildLiveHlsConfig(false);

    expect(config.lowLatencyMode).toBe(false);
    expect(config.progressive).toBe(true);
    expect(config.liveSyncDurationCount).toBe(3);
    expect(config.liveMaxLatencyDurationCount).toBeGreaterThan(
      config.liveSyncDurationCount,
    );
    expect(config.maxLiveSyncPlaybackRate).toBeGreaterThan(1);
  });
});

describe("SCRAPE_VOD_DASH_CONFIG", () => {
  it("keeps live DASH closer to the edge and reuses init segments", () => {
    expect(SCRAPE_VOD_DASH_CONFIG.streaming?.cacheInitSegments).toBe(true);
    expect(
      SCRAPE_VOD_DASH_CONFIG.streaming?.delay?.liveDelayFragmentCount,
    ).toBe(2);
    expect(SCRAPE_VOD_DASH_CONFIG.streaming?.liveCatchup?.enabled).toBe(true);
    expect(
      SCRAPE_VOD_DASH_CONFIG.streaming?.liveCatchup?.playbackRate?.max,
    ).toBeGreaterThan(0);
    expect(SCRAPE_VOD_DASH_CONFIG.streaming?.abr?.limitBitrateByPortal).toBe(
      true,
    );
  });
});
