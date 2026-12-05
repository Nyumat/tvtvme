import { describe, expect, it } from "vitest";

import {
  anilistEpisodeForAbsoluteSeason,
  mappingSegmentsUseAbsoluteNumbers,
  seasonNumbersForGroupedDisplay,
} from "@/lib/anime/grouped-tmdb-season-plan";
import type { MappingSegment } from "@/lib/anime/tmdb-anilist-map";

const segment = (
  startEpisode: number,
  endEpisode: number,
  anilistMediaId = 21,
): MappingSegment => ({
  startEpisode,
  endEpisode,
  anilistMediaId,
});

describe("seasonNumbersForGroupedDisplay", () => {
  it("drops a bundled season TMDB does not publish and keeps the real one", () => {
    expect(
      seasonNumbersForGroupedDisplay({
        shellSeasonNumbers: [0, 1],
        groupedSeasonNumbers: [1, 2],
      }),
    ).toEqual([1]);
  });

  it("adds later TMDB seasons a single AniList row never grouped", () => {
    expect(
      seasonNumbersForGroupedDisplay({
        shellSeasonNumbers: [1, 2, 3],
        groupedSeasonNumbers: [1],
      }),
    ).toEqual([1, 2, 3]);
  });

  it("keeps the bundle when the TMDB shell is unavailable", () => {
    expect(
      seasonNumbersForGroupedDisplay({
        shellSeasonNumbers: [],
        groupedSeasonNumbers: [1, 2, 3, 4],
      }),
    ).toEqual([1, 2, 3, 4]);
  });

  it("does not invent seasons when Fribb has no grouping", () => {
    expect(
      seasonNumbersForGroupedDisplay({
        shellSeasonNumbers: [1, 2],
        groupedSeasonNumbers: [],
      }),
    ).toEqual([]);
  });
});

describe("absolute AniBridge episode blocks", () => {
  it("detects a season whose ranges start past the local episode count", () => {
    expect(mappingSegmentsUseAbsoluteNumbers([segment(62, 77)], 16)).toBe(true);
    expect(mappingSegmentsUseAbsoluteNumbers([segment(1, 59)], 59)).toBe(false);
    expect(mappingSegmentsUseAbsoluteNumbers([segment(1, 25)], null)).toBe(
      false,
    );
  });

  it("maps a local episode back to the absolute AniList number", () => {
    expect(anilistEpisodeForAbsoluteSeason([segment(62, 77)], 1)).toEqual({
      anilistId: 21,
      absoluteEpisode: 62,
    });
    expect(anilistEpisodeForAbsoluteSeason([segment(62, 77)], 16)).toEqual({
      anilistId: 21,
      absoluteEpisode: 77,
    });
    expect(
      anilistEpisodeForAbsoluteSeason(
        [segment(1089, Number.MAX_SAFE_INTEGER)],
        67,
      ),
    ).toEqual({ anilistId: 21, absoluteEpisode: 1155 });
  });
});
