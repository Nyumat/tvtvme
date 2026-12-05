import { beforeEach, describe, expect, it } from "vitest";

import {
  clearSignedInLedger,
  listLedgerEntries,
  readGuestLastTvEpisode,
  removeTitleFromPlaybackLedger,
  resetGuestLedger,
  setSignedInLedger,
} from "@/lib/playback/progress-ledger-facade";
import {
  getLatestTvPlaybackCoords,
  getRememberedLastTvEpisode,
  setPlaybackProgress,
} from "@/lib/playback/progress-storage";
import { resolveLocalTvWatchCoords } from "@/lib/tv-watch-target";

describe("progress-ledger-facade guest boundary", () => {
  beforeEach(() => {
    resetGuestLedger();
    clearSignedInLedger();
  });

  it("does not mirror signed-in tv coords into guest last-episode memory", () => {
    setSignedInLedger([]);

    setPlaybackProgress(
      {
        mediaType: "tv",
        contentId: 1399,
        seasonNumber: 2,
        episodeNumber: 4,
      },
      { watched: 400, duration: 3600 },
    );

    expect(getRememberedLastTvEpisode(1399)).toBeNull();
    expect(readGuestLastTvEpisode(1399)).toBeNull();
    expect(getLatestTvPlaybackCoords(1399)).toEqual(
      expect.objectContaining({
        seasonNumber: 2,
        episodeNumber: 4,
      }),
    );
  });

  it("remembers guest tv coords for guests", () => {
    setPlaybackProgress(
      {
        mediaType: "tv",
        contentId: 1399,
        seasonNumber: 2,
        episodeNumber: 4,
      },
      { watched: 400, duration: 3600 },
    );

    expect(getRememberedLastTvEpisode(1399)).toEqual(
      expect.objectContaining({
        seasonNumber: 2,
        episodeNumber: 4,
      }),
    );
  });

  it("removes every episode of a guest title and preserves a movie with the same ID", () => {
    const title = { mediaType: "tv", contentId: 1399 } as const;
    for (const episodeNumber of [1, 2]) {
      setPlaybackProgress(
        { ...title, seasonNumber: 1, episodeNumber },
        { watched: 100, duration: 1000 },
      );
    }
    setPlaybackProgress(
      { mediaType: "movie", contentId: 1399 },
      { watched: 100, duration: 1000 },
    );

    removeTitleFromPlaybackLedger(title, null);

    expect(listLedgerEntries()).toEqual([
      expect.objectContaining({ mediaType: "movie", contentId: 1399 }),
    ]);
    expect(resolveLocalTvWatchCoords(1399)).toBeNull();
  });

  it("clears guest coords on resetGuestLedger", () => {
    setPlaybackProgress(
      {
        mediaType: "tv",
        contentId: 1399,
        seasonNumber: 1,
        episodeNumber: 1,
      },
      { watched: 100, duration: 1000 },
    );

    resetGuestLedger();

    expect(resolveLocalTvWatchCoords(1399)).toBeNull();
  });
});
