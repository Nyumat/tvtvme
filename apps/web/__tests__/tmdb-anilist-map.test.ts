import { describe, expect, it } from "vitest";

import {
  animeSeasonNumberForEpisode,
  buildEpisodesFromMappingSegments,
  buildEpisodesFromMappingSegmentsPreservingSpecials,
  buildUnknownEpisodeCountSegment,
  courSelectSpecialIndex,
  episodeListPresentation,
  episodesForSelectedCour,
  findSegmentForEpisode,
  formatCourSelectLabel,
  inferMappingConfidence,
  relativeEpisodeInSegment,
  resolveAnimeEpisodeCoords,
  toAnimeDisplayCoords,
} from "@/lib/anime/tmdb-anilist-map";
import type { Episode } from "@/lib/domain/typings";

describe("tmdb-anilist-map", () => {
  const segments = [
    { startEpisode: 1, endEpisode: 12, anilistMediaId: 100 },
    { startEpisode: 13, endEpisode: 24, anilistMediaId: 200 },
  ];

  it("finds the segment for a TMDB episode number", () => {
    expect(findSegmentForEpisode(segments, 5)?.anilistMediaId).toBe(100);
    expect(findSegmentForEpisode(segments, 20)?.anilistMediaId).toBe(200);
    expect(findSegmentForEpisode(segments, 99)).toBeNull();
  });

  it("computes relative episode numbers inside a segment", () => {
    expect(relativeEpisodeInSegment(segments[0], 5)).toBe(5);
    expect(relativeEpisodeInSegment(segments[1], 20)).toBe(8);
  });

  it("resolves coords from segments with confidence", () => {
    const resolved = resolveAnimeEpisodeCoords({
      segments,
      tmdbEpisodeNumber: 20,
      fallbackAnilistId: 999,
      confidence: "high",
    });

    expect(resolved.anilistId).toBe(200);
    expect(resolved.relativeEpisodeNumber).toBe(8);
    expect(resolved.animeSeasonNumber).toBe(2);
    expect(resolved.confidence).toBe("high");
  });

  it("maps TMDB absolute episodes to anime display seasons", () => {
    expect(toAnimeDisplayCoords(segments, 5)).toEqual({
      seasonNumber: 1,
      episodeNumber: 5,
    });
    expect(toAnimeDisplayCoords(segments, 20)).toEqual({
      seasonNumber: 2,
      episodeNumber: 8,
    });
    expect(animeSeasonNumberForEpisode(segments, 13)).toBe(2);
  });

  it("falls back to source AniList id when no segment matches", () => {
    const resolved = resolveAnimeEpisodeCoords({
      segments: [],
      tmdbEpisodeNumber: 3,
      fallbackAnilistId: 170913,
      confidence: "low",
    });

    expect(resolved.anilistId).toBe(170913);
    expect(resolved.relativeEpisodeNumber).toBe(3);
    expect(resolved.confidence).toBe("low");
  });

  it("infers high confidence when source AniList id is used", () => {
    expect(inferMappingConfidence(segments, 2, 100)).toBe("high");
  });

  it("infers low confidence for empty mappings", () => {
    expect(inferMappingConfidence([], 0)).toBe("low");
  });

  it("preserves absolute TMDB episode numbers for ongoing AniList shows", () => {
    expect(
      buildUnknownEpisodeCountSegment({
        anilistMediaId: 21,
        tmdbEpisodeCount: 26,
        tmdbEpisodeNumbers: [382, 383, 407],
      }),
    ).toEqual({
      startEpisode: 1,
      endEpisode: 407,
      anilistMediaId: 21,
    });
  });

  it("clamps open-ended segments to the TMDB episode ceiling", () => {
    const segmentsWithOpenTail = [
      { startEpisode: 1, endEpisode: 12, anilistMediaId: 100 },
      { startEpisode: 13, endEpisode: 24, anilistMediaId: 200 },
      {
        startEpisode: 25,
        endEpisode: Number.MAX_SAFE_INTEGER,
        anilistMediaId: 300,
      },
    ];

    const episodes = buildEpisodesFromMappingSegments(segmentsWithOpenTail, {
      maxEpisodeNumber: 30,
    });

    expect(episodes).toHaveLength(30);
    expect(episodes[episodes.length - 1]?.episode_number).toBe(30);
    expect(episodes[episodes.length - 1]?.sourceEpisodeNumber).toBe(6);
  });

  it("caps runaway episode lists even without a TMDB ceiling", () => {
    const episodes = buildEpisodesFromMappingSegments([
      {
        startEpisode: 1,
        endEpisode: Number.MAX_SAFE_INTEGER,
        anilistMediaId: 300,
      },
    ]);

    expect(episodes.length).toBeLessThanOrEqual(10_000);
  });

  it("keeps the TMDB season picker when a split-cour season sits among multiple seasons", () => {
    expect(
      episodeListPresentation({ tmdbSeasonCount: 4, segmentCount: 2 }),
    ).toEqual({
      splitCour: true,
      showTmdbSeasonSelect: true,
      showAnilistSeasonSelect: false,
      showCourSelect: true,
      courSelectReplacesSeasons: false,
    });
  });

  it("replaces the season picker with cours when TMDB only has one season", () => {
    expect(
      episodeListPresentation({ tmdbSeasonCount: 1, segmentCount: 2 }),
    ).toEqual({
      splitCour: true,
      showTmdbSeasonSelect: false,
      showAnilistSeasonSelect: false,
      showCourSelect: true,
      courSelectReplacesSeasons: true,
    });
  });

  it("uses an AniList season picker and hides TMDB seasons on anime routes", () => {
    expect(
      episodeListPresentation({
        isAnilistRoute: true,
        anilistFranchiseSeasonCount: 6,
        anilistSegmentsInDisplaySeason: 1,
        tmdbSeasonCount: 6,
        segmentCount: 2,
      }),
    ).toEqual({
      splitCour: false,
      showTmdbSeasonSelect: false,
      showAnilistSeasonSelect: true,
      showCourSelect: false,
      courSelectReplacesSeasons: false,
    });
  });

  it("labels cours as parts when they sit beside TMDB seasons", () => {
    expect(
      formatCourSelectLabel(segments[1], 1, { besideTmdbSeasons: true }),
    ).toBe("Part 2 · 12 eps");
    expect(
      formatCourSelectLabel(segments[1], 1, { besideTmdbSeasons: false }),
    ).toBe("Season 2");
  });

  it("labels flagged specials separately from cours", () => {
    const aotSeasonFour = [
      { startEpisode: 1, endEpisode: 16, anilistMediaId: 110277 },
      { startEpisode: 17, endEpisode: 28, anilistMediaId: 131681 },
      {
        startEpisode: 29,
        endEpisode: 29,
        anilistMediaId: 146984,
        isSpecial: true,
      },
      {
        startEpisode: 30,
        endEpisode: 30,
        anilistMediaId: 162314,
        isSpecial: true,
      },
    ];

    expect(courSelectSpecialIndex(aotSeasonFour, 2)).toBe(0);
    expect(courSelectSpecialIndex(aotSeasonFour, 3)).toBe(1);
    expect(courSelectSpecialIndex(aotSeasonFour, 0)).toBeNull();
    expect(
      formatCourSelectLabel(aotSeasonFour[2]!, 2, {
        besideTmdbSeasons: true,
        specialIndex: 0,
      }),
    ).toBe("Special 1");
    expect(
      formatCourSelectLabel(aotSeasonFour[3]!, 3, {
        besideTmdbSeasons: true,
        specialIndex: 1,
      }),
    ).toBe("Special 2");
  });

  it("keeps final-chapter specials that sit past the TMDB season ceiling", () => {
    const episodes = buildEpisodesFromMappingSegmentsPreservingSpecials(
      [
        { startEpisode: 1, endEpisode: 16, anilistMediaId: 110277 },
        { startEpisode: 17, endEpisode: 28, anilistMediaId: 131681 },
        {
          startEpisode: 29,
          endEpisode: 29,
          anilistMediaId: 146984,
          isSpecial: true,
        },
        {
          startEpisode: 30,
          endEpisode: 30,
          anilistMediaId: 162314,
          isSpecial: true,
        },
      ],
      { maxEpisodeNumber: 28, runtime: 24 },
    );

    expect(episodes).toHaveLength(30);
    expect(episodes[28]).toMatchObject({
      episode_number: 29,
      sourceAnilistId: 146984,
      sourceEpisodeNumber: 1,
      runtime: null,
    });
    expect(episodes[29]).toMatchObject({
      episode_number: 30,
      sourceAnilistId: 162314,
      sourceEpisodeNumber: 1,
    });
  });

  it("shows only the selected special instead of the rest of the season", () => {
    const segments = [
      { startEpisode: 1, endEpisode: 16, anilistMediaId: 110277 },
      { startEpisode: 17, endEpisode: 28, anilistMediaId: 131681 },
      { startEpisode: 29, endEpisode: 29, anilistMediaId: 146984 },
      { startEpisode: 30, endEpisode: 30, anilistMediaId: 162314 },
    ];
    const episodes = Array.from({ length: 28 }, (_, index) => ({
      id: index + 1,
      name: `Episode ${index + 1}`,
      overview: "",
      episode_number: index + 1,
      air_date: "",
      still_path: null,
      runtime: 24,
      vote_average: 0,
      vote_count: 0,
    })) satisfies Episode[];

    expect(episodesForSelectedCour(episodes, segments, 2)).toEqual([]);
    expect(
      episodesForSelectedCour(
        [
          ...episodes,
          {
            id: 29,
            name: "The Final Chapters Special (1)",
            overview: "",
            episode_number: 29,
            air_date: "",
            still_path: null,
            runtime: 61,
            vote_average: 0,
            vote_count: 0,
          },
        ],
        segments,
        2,
      ).map((episode) => episode.episode_number),
    ).toEqual([29]);
  });

  it("omits the episode count for open-ended cour segments", () => {
    const openEnded = {
      startEpisode: 49,
      endEpisode: Number.MAX_SAFE_INTEGER,
      anilistMediaId: 300,
    };

    expect(
      formatCourSelectLabel(openEnded, 4, { besideTmdbSeasons: true }),
    ).toBe("Part 5");
    expect(
      formatCourSelectLabel(openEnded, 4, { besideTmdbSeasons: false }),
    ).toBe("Season 5");
  });
});
