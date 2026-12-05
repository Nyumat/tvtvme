import { beforeEach, describe, expect, it } from "vitest";

import {
  getRememberedLastTvEpisode,
  mergePlaybackProgressEntry,
  rememberLastTvEpisode,
  setPlaybackProgress,
  getPlaybackProgress,
} from "@/lib/playback/progress-storage";
import {
  clearSignedInLedger,
  resetGuestLedger,
} from "@/lib/playback/progress-ledger-facade";

describe("mergePlaybackProgressEntry", () => {
  it("accepts a newer write outright", () => {
    const merged = mergePlaybackProgressEntry(
      { watched: 100, duration: 1000, updatedAt: 100 },
      { watched: 250, duration: 1000 },
      200,
    );

    expect(merged).toEqual({
      watched: 250,
      duration: 1000,
      updatedAt: 200,
    });
  });

  it("keeps the newer timestamp when an older write arrives late", () => {
    const merged = mergePlaybackProgressEntry(
      { watched: 500, duration: 1000, updatedAt: 500 },
      { watched: 100, duration: 1000 },
      100,
    );

    expect(merged).toEqual({
      watched: 500,
      duration: 1000,
      updatedAt: 500,
    });
  });

  it("keeps the highest watched when a slightly stale write arrives late", () => {
    const merged = mergePlaybackProgressEntry(
      { watched: 640, duration: 1000, updatedAt: 5_000 },
      { watched: 610, duration: 1000 },
      5_500,
    );

    expect(merged).toEqual({
      watched: 640,
      duration: 1000,
      updatedAt: 5_500,
    });
  });

  it("accepts a deliberate large rewind even when timestamps are newer", () => {
    const merged = mergePlaybackProgressEntry(
      { watched: 640, duration: 1000, updatedAt: 5_000 },
      { watched: 100, duration: 1000 },
      5_500,
    );

    expect(merged).toEqual({
      watched: 100,
      duration: 1000,
      updatedAt: 5_500,
    });
  });

  it("still accepts higher watched from a slower tab when timestamps are stale", () => {
    const merged = mergePlaybackProgressEntry(
      { watched: 100, duration: 1000, updatedAt: 500 },
      { watched: 450, duration: 1000 },
      100,
    );

    expect(merged).toEqual({
      watched: 450,
      duration: 1000,
      updatedAt: 500,
    });
  });
});

describe("setPlaybackProgress", () => {
  it("merges per-key without dropping unrelated titles", () => {
    resetGuestLedger();

    setPlaybackProgress(
      { mediaType: "movie", contentId: 550 },
      { watched: 100, duration: 1000 },
    );
    setPlaybackProgress(
      { mediaType: "tv", contentId: 1399, seasonNumber: 1, episodeNumber: 1 },
      { watched: 200, duration: 2000 },
    );

    expect(getPlaybackProgress({ mediaType: "movie", contentId: 550 })).toEqual(
      expect.objectContaining({ watched: 100 }),
    );
    expect(
      getPlaybackProgress({
        mediaType: "tv",
        contentId: 1399,
        seasonNumber: 1,
        episodeNumber: 1,
      }),
    ).toEqual(expect.objectContaining({ watched: 200 }));
  });
});

describe("rememberLastTvEpisode", () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearSignedInLedger();
    resetGuestLedger();
  });

  it("preserves the saved position when selecting an episode to resume", () => {
    const key = {
      mediaType: "tv" as const,
      contentId: 1399,
      seasonNumber: 2,
      episodeNumber: 4,
    };
    setPlaybackProgress(key, { watched: 1200, duration: 3600 });
    const saved = getPlaybackProgress(key);
    const selectedAt = Date.now() + 1000;

    rememberLastTvEpisode(1399, 2, 4, selectedAt);

    expect(getPlaybackProgress(key)).toEqual(saved);
    expect(getRememberedLastTvEpisode(1399)).toEqual({
      seasonNumber: 2,
      episodeNumber: 4,
      updatedAt: selectedAt,
    });
  });

  it("remembers a selection without creating playback progress", () => {
    const selectedAt = 1_700_000_000_000;

    rememberLastTvEpisode(1399, 3, 1, selectedAt);

    expect(getRememberedLastTvEpisode(1399)).toEqual({
      seasonNumber: 3,
      episodeNumber: 1,
      updatedAt: selectedAt,
    });
    expect(
      getPlaybackProgress({
        mediaType: "tv",
        contentId: 1399,
        seasonNumber: 3,
        episodeNumber: 1,
      }),
    ).toBeNull();
  });
});
