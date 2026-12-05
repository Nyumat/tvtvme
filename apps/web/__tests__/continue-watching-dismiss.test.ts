import { beforeEach, describe, expect, it } from "vitest";

import {
  CONTINUE_WATCHING_DISMISSALS_STORAGE_KEY,
  continueWatchingTitleKey,
  dismissContinueWatchingTitle,
  filterDismissedContinueWatching,
  isContinueWatchingDismissalActive,
  isContinueWatchingTitleDismissed,
  progressShouldClearContinueWatchingDismissal,
  readContinueWatchingDismissals,
  resetContinueWatchingDismissals,
} from "@/lib/playback/continue-watching-dismiss";

describe("continueWatchingTitleKey", () => {
  it("formats movie and tv title keys", () => {
    expect(continueWatchingTitleKey("movie", 550)).toBe("movie:550");
    expect(continueWatchingTitleKey("tv", 1399)).toBe("tv:1399");
  });
});

describe("continue-watching dismissals", () => {
  beforeEach(() => {
    resetContinueWatchingDismissals();
    localStorage.clear();
    globalThis.fetch = async () => ({ ok: true }) as Response;
  });

  it("hides a dismissed title from the continue watching list", () => {
    const dismissedAt = 1_000;
    dismissContinueWatchingTitle("movie", 550, dismissedAt);

    expect(readContinueWatchingDismissals()).toEqual({
      "movie:550": { dismissedAt },
    });
    expect(
      isContinueWatchingTitleDismissed({
        mediaType: "movie",
        contentId: 550,
        updatedAt: dismissedAt,
      }),
    ).toBe(true);

    const visible = filterDismissedContinueWatching([
      {
        mediaType: "movie" as const,
        contentId: 550,
        updatedAt: 500,
        title: "Fight Club",
      },
    ]);

    expect(visible).toEqual([]);
  });

  it("brings the title back when updatedAt is newer than dismissedAt", () => {
    dismissContinueWatchingTitle("tv", 1399, 1_000);

    expect(
      isContinueWatchingTitleDismissed({
        mediaType: "tv",
        contentId: 1399,
        updatedAt: 1_001,
      }),
    ).toBe(false);

    const visible = filterDismissedContinueWatching([
      {
        mediaType: "tv" as const,
        contentId: 1399,
        updatedAt: 2_000,
        title: "Game of Thrones",
      },
    ]);

    expect(visible).toHaveLength(1);
    expect(visible[0]?.contentId).toBe(1399);
  });

  it("leaves other titles visible", () => {
    dismissContinueWatchingTitle("movie", 550, 1_000);

    const visible = filterDismissedContinueWatching([
      {
        mediaType: "movie" as const,
        contentId: 550,
        updatedAt: 500,
        title: "Fight Club",
      },
      {
        mediaType: "movie" as const,
        contentId: 551,
        updatedAt: 500,
        title: "Other Movie",
      },
      {
        mediaType: "tv" as const,
        contentId: 550,
        updatedAt: 500,
        title: "Same id, different type",
      },
    ]);

    expect(
      visible.map((item) => `${item.mediaType}:${item.contentId}`),
    ).toEqual(["movie:551", "tv:550"]);
  });

  it("keeps a dismissal in localStorage across a reload", async () => {
    const dismissedAt = 1_700_000_000_000;
    await dismissContinueWatchingTitle("movie", 550, dismissedAt);

    expect(
      JSON.parse(
        localStorage.getItem(CONTINUE_WATCHING_DISMISSALS_STORAGE_KEY) ?? "{}",
      ),
    ).toEqual({ "movie:550": { dismissedAt } });

    resetContinueWatchingDismissals();
    localStorage.setItem(
      CONTINUE_WATCHING_DISMISSALS_STORAGE_KEY,
      JSON.stringify({ "movie:550": { dismissedAt } }),
    );

    expect(readContinueWatchingDismissals()).toEqual({
      "movie:550": { dismissedAt },
    });
    expect(isContinueWatchingDismissalActive("movie", 550)).toBe(true);
  });
});

describe("progressShouldClearContinueWatchingDismissal", () => {
  const dismissedAt = new Date("2026-11-26T12:33:00.000Z");

  it("keeps the hide when the same episode reports more progress", () => {
    expect(
      progressShouldClearContinueWatchingDismissal({
        dismissedAt,
        mediaType: "tv",
        seasonNumber: 2,
        episodeNumber: 4,
        lastWatchedSeason: 2,
        lastWatchedEpisode: 4,
      }),
    ).toBe(false);
  });

  it("clears the hide when playback moves to another episode", () => {
    expect(
      progressShouldClearContinueWatchingDismissal({
        dismissedAt,
        mediaType: "tv",
        seasonNumber: 2,
        episodeNumber: 5,
        lastWatchedSeason: 2,
        lastWatchedEpisode: 4,
      }),
    ).toBe(true);
  });

  it("keeps a movie hide", () => {
    expect(
      progressShouldClearContinueWatchingDismissal({
        dismissedAt,
        mediaType: "movie",
        lastWatchedSeason: null,
        lastWatchedEpisode: null,
      }),
    ).toBe(false);
  });
});
