import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Episode } from "@/lib/domain/typings";
import { resetGuestLedger } from "@/lib/playback/progress-ledger-facade";
import { setPlaybackProgress } from "@/lib/playback/progress-storage";
import {
  resolveTvContinuation,
  resolveTvPlayTarget,
  type TvPlayTargetLoaders,
} from "@/lib/playback/tv-play-target";

const SHOW_ID = 77_001;

const episode = (episodeNumber: number): Episode => ({
  id: episodeNumber,
  episode_number: episodeNumber,
  name: `Episode ${episodeNumber}`,
  overview: "",
  still_path: null,
  air_date: "2020-01-01",
  vote_average: 0,
  runtime: null,
});

const loaders = (
  next: { seasonNumber: number; episodeNumber: number } | null,
  episodes: Episode[] = [episode(1), episode(2), episode(3), episode(4)],
): TvPlayTargetLoaders => ({
  loadSeason: vi.fn(async () => episodes),
  loadNextEpisode: vi.fn(async () => next),
});

const saveProgress = (episodeNumber: number, watched: number) =>
  setPlaybackProgress(
    {
      mediaType: "tv",
      contentId: SHOW_ID,
      seasonNumber: 1,
      episodeNumber,
    },
    { watched, duration: 1440 },
  );

beforeEach(() => {
  resetGuestLedger();
});

describe("resolveTvContinuation", () => {
  it("resumes an unfinished episode instead of skipping it", () => {
    saveProgress(3, 600);

    expect(
      resolveTvContinuation(SHOW_ID, { seasonNumber: 1, episodeNumber: 3 }),
    ).toEqual({
      kind: "play",
      coords: { seasonNumber: 1, episodeNumber: 3 },
      resume: true,
    });
  });

  it("advances past a finished episode", () => {
    saveProgress(3, 1400);

    expect(
      resolveTvContinuation(SHOW_ID, { seasonNumber: 1, episodeNumber: 3 }),
    ).toEqual({
      kind: "advance",
      after: { seasonNumber: 1, episodeNumber: 3 },
    });
  });

  it("does not infer completion from saved coordinates alone", () => {
    expect(
      resolveTvContinuation(SHOW_ID, { seasonNumber: 1, episodeNumber: 3 }),
    ).toEqual({
      kind: "play",
      coords: { seasonNumber: 1, episodeNumber: 3 },
      resume: false,
    });
  });

  it("starts from the first released episode without coordinates", () => {
    expect(resolveTvContinuation(SHOW_ID, null)).toEqual({
      kind: "advance",
      after: null,
    });
  });
});

describe("resolveTvPlayTarget", () => {
  it("returns the resumed episode with its season list", async () => {
    const target = await resolveTvPlayTarget(
      {
        kind: "play",
        coords: { seasonNumber: 1, episodeNumber: 3 },
        resume: true,
      },
      loaders(null),
    );

    expect(target).toMatchObject({
      kind: "ready",
      seasonNumber: 1,
      episode: { episode_number: 3 },
      resume: true,
    });
  });

  it("plays the next episode from the start after a finished one", async () => {
    const deps = loaders({ seasonNumber: 1, episodeNumber: 4 });
    const target = await resolveTvPlayTarget(
      { kind: "advance", after: { seasonNumber: 1, episodeNumber: 3 } },
      deps,
    );

    expect(deps.loadNextEpisode).toHaveBeenCalledWith(
      { seasonNumber: 1, episodeNumber: 3 },
      undefined,
    );
    expect(target).toMatchObject({
      kind: "ready",
      episode: { episode_number: 4 },
      resume: false,
    });
  });

  it("reports caught up instead of replaying", async () => {
    const deps = loaders(null);
    await expect(
      resolveTvPlayTarget(
        { kind: "advance", after: { seasonNumber: 1, episodeNumber: 4 } },
        deps,
      ),
    ).resolves.toEqual({ kind: "caught-up" });
    expect(deps.loadSeason).not.toHaveBeenCalled();
  });

  it("never falls back to the season's first episode", async () => {
    await expect(
      resolveTvPlayTarget(
        {
          kind: "play",
          coords: { seasonNumber: 1, episodeNumber: 9 },
          resume: false,
        },
        loaders(null),
      ),
    ).resolves.toEqual({
      kind: "missing-episode",
      coords: { seasonNumber: 1, episodeNumber: 9 },
    });
  });
});
