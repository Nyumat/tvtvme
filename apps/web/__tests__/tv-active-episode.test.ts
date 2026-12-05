import { describe, expect, it } from "vitest";

import type { Episode } from "@/lib/domain/typings";
import {
  episodeToActiveCandidate,
  isActiveEpisode,
  type ActiveTvEpisode,
} from "@/lib/tv-active-episode";

const stubEpisode = (
  overrides: Partial<Episode> & Pick<Episode, "id" | "episode_number">,
): Episode => ({
  name: `Episode ${overrides.episode_number}`,
  overview: "",
  air_date: "",
  still_path: null,
  runtime: null,
  ...overrides,
});

const active = (
  episode: Episode,
  seasonNumber: number | null,
): ActiveTvEpisode => ({
  episode,
  seasonNumber,
});

describe("isActiveEpisode", () => {
  it("matches on episode id", () => {
    const playing = stubEpisode({ id: 10, episode_number: 3 });
    const candidate = { id: 10, seasonNumber: 1, episodeNumber: 3 };

    expect(isActiveEpisode(candidate, active(playing, 1))).toBe(true);
  });

  it("matches on TMDB source coordinates when display numbers differ", () => {
    const playing = stubEpisode({
      id: 999,
      episode_number: 4,
      sourceTmdbSeasonNumber: 2,
      sourceTmdbEpisodeNumber: 11,
    });
    const candidate = {
      id: 111,
      seasonNumber: 2,
      episodeNumber: 11,
      sourceTmdbSeasonNumber: 2,
      sourceTmdbEpisodeNumber: 11,
    };

    expect(isActiveEpisode(candidate, active(playing, 5))).toBe(true);
  });

  it("falls back to season + episode numbers", () => {
    const playing = stubEpisode({ id: 42, episode_number: 7 });
    const candidate = { id: 7, seasonNumber: 1, episodeNumber: 7 };

    expect(isActiveEpisode(candidate, active(playing, 1))).toBe(true);
  });

  it("does not fall back to episode number across different seasons", () => {
    const playing = stubEpisode({ id: 42, episode_number: 7 });
    const candidate = { id: 7, seasonNumber: 2, episodeNumber: 7 };

    expect(isActiveEpisode(candidate, active(playing, 1))).toBe(false);
  });

  it("returns false when nothing is playing", () => {
    const candidate = { id: 10, seasonNumber: 1, episodeNumber: 3 };

    expect(isActiveEpisode(candidate, null)).toBe(false);
    expect(isActiveEpisode(candidate, undefined)).toBe(false);
  });
});

describe("episodeToActiveCandidate", () => {
  it("carries source coordinates through", () => {
    const episode = stubEpisode({
      id: 5,
      episode_number: 2,
      sourceTmdbSeasonNumber: 3,
      sourceTmdbEpisodeNumber: 9,
      sourceAnilistId: 77,
      sourceEpisodeNumber: 4,
    });

    expect(episodeToActiveCandidate(episode, 3)).toEqual({
      id: 5,
      seasonNumber: 3,
      episodeNumber: 2,
      sourceTmdbSeasonNumber: 3,
      sourceTmdbEpisodeNumber: 9,
      sourceAnilistId: 77,
      sourceEpisodeNumber: 4,
    });
  });
});
