import { describe, expect, it } from "vitest";

import {
  buildAnilistDisplaySeasonEpisodes,
  displayFranchiseSeasons,
  overlayTmdbEpisodeMetadata,
  type AnilistDisplaySeasonEpisodesInput,
} from "@/lib/anime/anilist-display-seasons";
import type { AniBridgeSeasonMappings } from "@/lib/anime/anibridge-season-segments";
import type { SeasonEpisodeSource } from "@/lib/anilist-franchise-display";
import type { Episode } from "@/lib/domain/typings";
import type { FribbAnimeRow } from "@/lib/fribb-core";
import type { SpecialSeasonGroup } from "@/lib/anime/special-seasons";
import {
  AOT_TMDB_SHOW_ID,
  aotAniBridgeMappings,
  aotFribbRows,
} from "./fixtures/aot-mapping-fixtures";

const HXH_TMDB_SHOW_ID = 46298;
const HXH_ANILIST_ID = 11061;

const hxhMappings: AniBridgeSeasonMappings = {
  "tmdb_show:46298:s1": {
    "anilist:11061": { "1-62": "1-62" },
  },
  "tmdb_show:46298:s2": {
    "anilist:11061": { "63-136": "63-136" },
  },
  "tmdb_show:46298:s3": {
    "anilist:11061": { "137-148": "137-148" },
  },
};

const aotFranchiseSeasons = [
  { anilistId: 16498, seasonNumber: 1 },
  { anilistId: 20958, seasonNumber: 2 },
  { anilistId: 99147, seasonNumber: 3 },
  { anilistId: 104578, seasonNumber: 4 },
  { anilistId: 110277, seasonNumber: 5 },
  { anilistId: 131681, seasonNumber: 6 },
  { anilistId: 146984, seasonNumber: 7 },
] as const;

const buildEpisodes = (media: SeasonEpisodeSource): Episode[] => {
  const count = media.episodes ?? (media.format === "SPECIAL" ? 1 : 0);
  return Array.from({ length: count }, (_, index) => ({
    id: media.id * 10_000 + index + 1,
    name:
      media.format === "SPECIAL"
        ? (media.title?.english ?? `Episode ${index + 1}`)
        : `Episode ${index + 1}`,
    overview: "",
    episode_number: index + 1,
    air_date: "",
    still_path: null,
    runtime: 24,
    vote_average: 0,
    vote_count: 0,
    sourceAnilistId: media.id,
    sourceEpisodeNumber: index + 1,
  }));
};

const media = (
  id: number,
  episodes: number,
  format = "TV",
  title?: string,
): SeasonEpisodeSource => ({
  id,
  episodes,
  format,
  title: title ? { english: title } : { english: `Show ${id}` },
});

const seasonsFor = (
  entries: ReadonlyArray<readonly [number, SeasonEpisodeSource]>,
) => new Map(entries);

const buildInput = (
  overrides: Partial<AnilistDisplaySeasonEpisodesInput> &
    Pick<
      AnilistDisplaySeasonEpisodesInput,
      "anilistId" | "tmdbShowId" | "mappings"
    >,
): AnilistDisplaySeasonEpisodesInput => ({
  fribbRows: [],
  franchiseSeasons: [{ anilistId: overrides.anilistId, seasonNumber: 1 }],
  seasonsByAnilistId: seasonsFor([
    [overrides.anilistId, media(overrides.anilistId, 1)],
  ]),
  buildEpisodes,
  ...overrides,
});

describe("buildAnilistDisplaySeasonEpisodes", () => {
  it("merges every TMDB season of a single AniList entry into one absolute list", () => {
    const episodes = buildAnilistDisplaySeasonEpisodes(
      buildInput({
        anilistId: HXH_ANILIST_ID,
        tmdbShowId: HXH_TMDB_SHOW_ID,
        mappings: hxhMappings,
        seasonsByAnilistId: seasonsFor([
          [HXH_ANILIST_ID, media(HXH_ANILIST_ID, 148)],
        ]),
      }),
    );

    expect(episodes).toHaveLength(148);
    expect(episodes[0]?.episode_number).toBe(1);
    expect(episodes[61]?.sourceTmdbSeasonNumber).toBe(1);
    expect(episodes[61]?.episode_number).toBe(62);
    expect(episodes[130]).toMatchObject({
      episode_number: 131,
      sourceTmdbSeasonNumber: 2,
      sourceTmdbEpisodeNumber: 131,
      sourceAnilistId: HXH_ANILIST_ID,
      sourceEpisodeNumber: 131,
    });
    expect(episodes[147]?.episode_number).toBe(148);
    expect(episodes[147]?.sourceTmdbSeasonNumber).toBe(3);
  });

  it("copies TMDB titles onto the merged absolute list", () => {
    const episodes = buildAnilistDisplaySeasonEpisodes(
      buildInput({
        anilistId: HXH_ANILIST_ID,
        tmdbShowId: HXH_TMDB_SHOW_ID,
        mappings: hxhMappings,
      }),
    );
    const titled = overlayTmdbEpisodeMetadata(
      episodes,
      new Map([
        [
          1,
          [
            {
              id: 1,
              name: "Departure x And x Arrival",
              overview: "Gon leaves home.",
              episode_number: 1,
              air_date: "2011-10-02",
              still_path: "/departure.jpg",
              runtime: 24,
              vote_average: 8,
              vote_count: 10,
            },
          ],
        ],
      ]),
    );

    expect(titled[0]?.name).toBe("Departure x And x Arrival");
    expect(titled[0]?.still_path).toBe("/departure.jpg");
  });

  it("slices a shared TMDB season to one AniList cour", () => {
    const seasonsByAnilistId = seasonsFor([
      [16498, media(16498, 25)],
      [20958, media(20958, 12)],
      [99147, media(99147, 12)],
      [104578, media(104578, 10)],
      [110277, media(110277, 16)],
      [131681, media(131681, 12)],
    ]);
    const episodes = buildAnilistDisplaySeasonEpisodes(
      buildInput({
        anilistId: 16498,
        tmdbShowId: AOT_TMDB_SHOW_ID,
        mappings: aotAniBridgeMappings,
        fribbRows: aotFribbRows,
        franchiseSeasons: aotFranchiseSeasons,
        seasonsByAnilistId,
      }),
    );

    expect(episodes).toHaveLength(25);
    expect(episodes[0]).toMatchObject({
      episode_number: 1,
      sourceTmdbSeasonNumber: 1,
      sourceTmdbEpisodeNumber: 1,
      sourceAnilistId: 16498,
    });
    expect(episodes[24]?.episode_number).toBe(25);
  });

  it("keeps Final Season Part 2 to its own 12 episodes", () => {
    const episodes = buildAnilistDisplaySeasonEpisodes(
      buildInput({
        anilistId: 131681,
        tmdbShowId: AOT_TMDB_SHOW_ID,
        mappings: aotAniBridgeMappings,
        fribbRows: aotFribbRows,
        franchiseSeasons: aotFranchiseSeasons,
        seasonsByAnilistId: seasonsFor([[131681, media(131681, 12)]]),
      }),
    );

    expect(episodes).toHaveLength(12);
    expect(episodes[11]).toMatchObject({
      episode_number: 12,
      sourceAnilistId: 131681,
      sourceEpisodeNumber: 12,
      sourceTmdbSeasonNumber: 4,
      sourceTmdbEpisodeNumber: 28,
    });
  });

  const finaleMedia = seasonsFor([
    [131681, media(131681, 12)],
    [
      146984,
      media(146984, 1, "SPECIAL", "Attack on Titan: The Final Chapters Part 1"),
    ],
    [
      162314,
      media(162314, 1, "SPECIAL", "Attack on Titan: The Final Chapters Part 2"),
    ],
  ]);
  const finaleGroup: SpecialSeasonGroup = {
    kind: "finale",
    anilistIds: [146984, 162314],
    label: "The Final Chapters",
  };

  it("builds the finale season from TMDB season-0 coordinates", () => {
    const episodes = buildAnilistDisplaySeasonEpisodes(
      buildInput({
        anilistId: 146984,
        specialGroup: finaleGroup,
        tmdbShowId: AOT_TMDB_SHOW_ID,
        mappings: aotAniBridgeMappings,
        fribbRows: aotFribbRows as FribbAnimeRow[],
        franchiseSeasons: aotFranchiseSeasons,
        seasonsByAnilistId: finaleMedia,
        maxEpisodeByTmdbSeason: new Map([[4, 28]]),
      }),
    );

    expect(episodes).toHaveLength(2);
    expect(episodes[0]).toMatchObject({
      episode_number: 1,
      sourceAnilistId: 146984,
      sourceEpisodeNumber: 1,
      sourceTmdbSeasonNumber: 0,
      sourceTmdbEpisodeNumber: 36,
      isSpecial: true,
      name: "Episode 1",
    });
    expect(episodes[1]).toMatchObject({
      episode_number: 2,
      sourceAnilistId: 162314,
      sourceEpisodeNumber: 1,
      sourceTmdbSeasonNumber: 0,
      sourceTmdbEpisodeNumber: 37,
      isSpecial: true,
    });
  });

  it("takes TMDB season-0 titles for finale episodes", () => {
    const tmdbSpecial = (episodeNumber: number, name: string): Episode => ({
      id: episodeNumber,
      name,
      overview: "",
      episode_number: episodeNumber,
      air_date: "2023-03-04",
      still_path: `/s0e${episodeNumber}.jpg`,
      runtime: 61,
      vote_average: 0,
      vote_count: 0,
    });
    const titled = overlayTmdbEpisodeMetadata(
      buildAnilistDisplaySeasonEpisodes(
        buildInput({
          anilistId: 146984,
          specialGroup: finaleGroup,
          tmdbShowId: AOT_TMDB_SHOW_ID,
          mappings: aotAniBridgeMappings,
          fribbRows: aotFribbRows,
          seasonsByAnilistId: finaleMedia,
        }),
      ),
      new Map([
        [
          0,
          [
            tmdbSpecial(36, "The Final Chapters Special (1)"),
            tmdbSpecial(37, "The Final Chapters Special (2)"),
          ],
        ],
      ]),
    );

    expect(titled.map((episode) => episode.name)).toEqual([
      "The Final Chapters Special (1)",
      "The Final Chapters Special (2)",
    ]);
    expect(titled[0]?.still_path).toBe("/s0e36.jpg");
  });

  it("falls back to AniList media for a finale without a TMDB mapping", () => {
    const episodes = buildAnilistDisplaySeasonEpisodes(
      buildInput({
        anilistId: 146984,
        specialGroup: finaleGroup,
        tmdbShowId: null,
        mappings: {},
        seasonsByAnilistId: seasonsFor([
          [146984, media(146984, 1, "SPECIAL")],
          [162314, media(162314, 1, "SPECIAL")],
        ]),
      }),
    );

    expect(
      episodes.map((episode) => [
        episode.episode_number,
        episode.sourceAnilistId,
        episode.isSpecial,
      ]),
    ).toEqual([
      [1, 146984, true],
      [2, 162314, true],
    ]);
  });

  it("orders the leftover specials season by TMDB season-0 episode", () => {
    const episodes = buildAnilistDisplaySeasonEpisodes(
      buildInput({
        anilistId: 20691,
        specialGroup: {
          kind: "specials",
          anilistIds: [20691, 18397, 20811],
          label: "Specials",
        },
        tmdbShowId: AOT_TMDB_SHOW_ID,
        mappings: aotAniBridgeMappings,
        fribbRows: aotFribbRows,
        seasonsByAnilistId: seasonsFor([]),
      }),
    );

    expect(
      episodes.map((episode) => [
        episode.sourceTmdbEpisodeNumber,
        episode.sourceAnilistId,
        episode.sourceEpisodeNumber,
      ]),
    ).toEqual([
      [1, 20691, 1],
      [7, 18397, 1],
      [13, 18397, 2],
      [14, 18397, 3],
      [15, 20811, 1],
      [16, 20811, 2],
    ]);
    expect(episodes.map((episode) => episode.episode_number)).toEqual([
      1, 2, 3, 4, 5, 6,
    ]);
  });

  it("does not attach Final Season specials to Part 1", () => {
    const episodes = buildAnilistDisplaySeasonEpisodes(
      buildInput({
        anilistId: 110277,
        tmdbShowId: AOT_TMDB_SHOW_ID,
        mappings: aotAniBridgeMappings,
        fribbRows: aotFribbRows,
        franchiseSeasons: aotFranchiseSeasons,
        seasonsByAnilistId: seasonsFor([[110277, media(110277, 16)]]),
      }),
    );

    expect(episodes).toHaveLength(16);
    expect(
      episodes.every((episode) => episode.sourceAnilistId === 110277),
    ).toBe(true);
  });

  it("falls back to AniList episodes when there is no TMDB mapping", () => {
    const episodes = buildAnilistDisplaySeasonEpisodes(
      buildInput({
        anilistId: 999,
        tmdbShowId: null,
        mappings: {},
        seasonsByAnilistId: seasonsFor([[999, media(999, 3)]]),
      }),
    );

    expect(episodes.map((episode) => episode.episode_number)).toEqual([
      1, 2, 3,
    ]);
    expect(episodes[0]?.sourceTmdbSeasonNumber).toBeUndefined();
  });
});

describe("displayFranchiseSeasons", () => {
  it("drops special entries and appends each special group after the last cour", () => {
    const groups: SpecialSeasonGroup[] = [
      {
        kind: "finale",
        anilistIds: [146984, 162314],
        label: "The Final Chapters",
      },
      { kind: "specials", anilistIds: [20691, 18397], label: "Specials" },
    ];
    const visible = displayFranchiseSeasons(
      aotFranchiseSeasons,
      new Map([
        [146984, { format: "SPECIAL" }],
        [162314, { format: "SPECIAL" }],
      ]),
      groups,
    );

    expect(
      visible.map(({ anilistId, seasonNumber, specialGroup }) => [
        anilistId,
        seasonNumber,
        specialGroup?.kind ?? null,
      ]),
    ).toEqual([
      [16498, 1, null],
      [20958, 2, null],
      [99147, 3, null],
      [104578, 4, null],
      [110277, 5, null],
      [131681, 6, null],
      [146984, 7, "finale"],
      [20691, 8, "specials"],
    ]);
  });

  it("adds no extra seasons without special groups", () => {
    expect(
      displayFranchiseSeasons(
        aotFranchiseSeasons,
        new Map([[146984, { format: "SPECIAL" }]]),
      ),
    ).toHaveLength(6);
  });
});
