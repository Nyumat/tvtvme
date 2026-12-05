import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const movie = { mediaType: "movie" as const, contentId: 550 };
const episode = {
  mediaType: "tv" as const,
  contentId: 1399,
  seasonNumber: 2,
  episodeNumber: 4,
};

describe("guest playback persistence", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.resetModules();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("restores movie positions and the last watched episode in a fresh runtime", async () => {
    const storage = await import("@/lib/playback/progress-storage");
    storage.setPlaybackProgress(movie, { watched: 1200, duration: 7200 });
    storage.setPlaybackProgress(episode, { watched: 900, duration: 3600 });

    vi.resetModules();
    const reloaded = await import("@/lib/playback/progress-storage");
    const { movieWatchButtonLabel } = await import(
      "@/lib/playback/movie-watch-label"
    );
    const { resolveLocalTvWatchCoords } = await import("@/lib/tv-watch-target");

    expect(
      reloaded.resolveResumeTime(reloaded.getPlaybackProgress(movie)),
    ).toBe(1200);
    expect(
      reloaded.resolveResumeTime(reloaded.getPlaybackProgress(episode)),
    ).toBe(900);
    expect(movieWatchButtonLabel(550)).toBe("Resume");
    expect(resolveLocalTvWatchCoords(1399)).toEqual({
      seasonNumber: 2,
      episodeNumber: 4,
    });
  });

  it("keeps guest positions separate from account playback and legacy migration", async () => {
    const storage = await import("@/lib/playback/progress-storage");
    const ledger = await import("@/lib/playback/progress-ledger-facade");
    storage.setPlaybackProgress(movie, { watched: 1200, duration: 7200 });
    const guestSnapshot = window.localStorage.getItem(
      ledger.GUEST_PLAYBACK_LEDGER_STORAGE_KEY,
    );

    ledger.setSignedInLedger([]);
    expect(storage.getPlaybackProgress(movie)).toBeNull();
    storage.setPlaybackProgress(movie, { watched: 2400, duration: 7200 });
    storage.setPlaybackProgress(episode, { watched: 1800, duration: 3600 });
    expect(
      window.localStorage.getItem(ledger.GUEST_PLAYBACK_LEDGER_STORAGE_KEY),
    ).toBe(guestSnapshot);
    expect(storage.getRememberedLastTvEpisode(1399)).toBeNull();

    window.localStorage.removeItem(storage.PLAYBACK_PROGRESS_STORAGE_KEY);
    window.localStorage.removeItem(storage.LAST_TV_EPISODE_STORAGE_KEY);
    ledger.clearSignedInLedger();
    expect(storage.getPlaybackProgress(movie)?.watched).toBe(1200);
    expect(storage.getPlaybackProgress(episode)).toBeNull();
  });

  it("reads other tabs' updates before saving without losing unrelated titles", async () => {
    const storage = await import("@/lib/playback/progress-storage");
    const { GUEST_PLAYBACK_LEDGER_STORAGE_KEY } = await import(
      "@/lib/playback/progress-ledger-facade"
    );
    storage.setPlaybackProgress(movie, { watched: 1200, duration: 7200 });
    window.localStorage.setItem(
      GUEST_PLAYBACK_LEDGER_STORAGE_KEY,
      JSON.stringify({
        progress: {
          "tv:1399:2:4": {
            watched: 900,
            duration: 3600,
            updatedAt: Date.now(),
          },
        },
        lastTvEpisodes: {
          "1399": { seasonNumber: 2, episodeNumber: 4, updatedAt: Date.now() },
        },
      }),
    );

    expect(storage.getPlaybackProgress(episode)?.watched).toBe(900);
    storage.setPlaybackProgress(movie, { watched: 1500, duration: 7200 });
    vi.resetModules();
    const reloaded = await import("@/lib/playback/progress-storage");
    expect(reloaded.getPlaybackProgress(movie)?.watched).toBe(1500);
    expect(reloaded.getPlaybackProgress(episode)?.watched).toBe(900);
  });

  it("ignores invalid stored positions and episode coordinates", async () => {
    const storage = await import("@/lib/playback/progress-storage");
    const { GUEST_PLAYBACK_LEDGER_STORAGE_KEY } = await import(
      "@/lib/playback/progress-ledger-facade"
    );
    window.localStorage.setItem(
      GUEST_PLAYBACK_LEDGER_STORAGE_KEY,
      JSON.stringify({
        progress: {
          "movie:550::": { watched: "1200", duration: 7200, updatedAt: 1 },
          "tv:1399:2:4": { watched: 5000, duration: 3600, updatedAt: 1 },
          "movie:551::": { watched: 1200, duration: 7200, updatedAt: 1 },
        },
        lastTvEpisodes: {
          "1399": { seasonNumber: -1, episodeNumber: 4, updatedAt: 1 },
        },
      }),
    );

    expect(storage.getPlaybackProgress(movie)).toBeNull();
    expect(storage.getPlaybackProgress(episode)).toBeNull();
    expect(storage.getRememberedLastTvEpisode(1399)).toBeNull();
    expect(storage.listPlaybackProgress()).toHaveLength(1);
  });

  it("recovers from malformed JSON on the next save", async () => {
    const storage = await import("@/lib/playback/progress-storage");
    const { GUEST_PLAYBACK_LEDGER_STORAGE_KEY } = await import(
      "@/lib/playback/progress-ledger-facade"
    );
    window.localStorage.setItem(GUEST_PLAYBACK_LEDGER_STORAGE_KEY, "{broken");
    expect(storage.getPlaybackProgress(movie)).toBeNull();
    storage.setPlaybackProgress(movie, { watched: 1200, duration: 7200 });
    vi.resetModules();
    const reloaded = await import("@/lib/playback/progress-storage");
    expect(reloaded.getPlaybackProgress(movie)?.watched).toBe(1200);
  });

  it.each(["getItem", "setItem"] as const)(
    "keeps session progress when storage %s fails",
    async (method) => {
      const storage = await import("@/lib/playback/progress-storage");
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new DOMException("Storage unavailable", "QuotaExceededError");
      });
      expect(() =>
        storage.setPlaybackProgress(movie, { watched: 1200, duration: 7200 }),
      ).not.toThrow();
      expect(storage.getPlaybackProgress(movie)?.watched).toBe(1200);
    },
  );
});
