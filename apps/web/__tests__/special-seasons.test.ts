import { describe, expect, it } from "vitest";

import {
  deriveSpecialGroupLabel,
  extendMappingSegmentsWithSpecialChain,
  resolveSpecialSeasonGroups,
  resolveSpecialSequelChain,
  tagSpecialMappingSegments,
  tmdbZeroSeasonCoordsForAnilist,
  type SpecialSeasonMedia,
} from "@/lib/anime/special-seasons";
import {
  AOT_TMDB_SHOW_ID,
  aotAniBridgeMappings,
  aotFribbRows,
} from "./fixtures/aot-mapping-fixtures";

const AOT_COURS = [16498, 20958, 99147, 104578, 110277, 131681];

const sequel = (id: number, format: string) => ({
  relationType: "SEQUEL",
  node: { id, format },
});

// Live AniList titles and relations for the Final Season tail.
const aotLiveMedia = new Map<number, SpecialSeasonMedia>([
  [
    131681,
    {
      format: "TV",
      title: {
        english: "Attack on Titan Final Season Part 2",
        romaji: "Shingeki no Kyojin: The Final Season Part 2",
      },
      relations: { edges: [sequel(146984, "SPECIAL")] },
    },
  ],
  [
    146984,
    {
      format: "SPECIAL",
      title: {
        english: "Attack on Titan Final Season THE FINAL CHAPTERS Special 1",
        romaji: "Shingeki no Kyojin: The Final Season - Kanketsu-hen Zenpen",
      },
      relations: { edges: [sequel(162314, "SPECIAL")] },
    },
  ],
  [
    162314,
    {
      format: "SPECIAL",
      title: {
        english: "Attack on Titan Final Season THE FINAL CHAPTERS Special 2",
        romaji: "Shingeki no Kyojin: The Final Season - Kanketsu-hen Kouhen",
      },
      relations: { edges: [{ relationType: "PREQUEL", node: { id: 146984 } }] },
    },
  ],
]);

const aotContext = (mediaById?: ReadonlyMap<number, SpecialSeasonMedia>) => ({
  mappings: aotAniBridgeMappings,
  fribbRows: aotFribbRows,
  tmdbShowId: AOT_TMDB_SHOW_ID,
  mediaById,
});

describe("resolveSpecialSeasonGroups", () => {
  it("follows AniList SEQUEL specials and titles the finale from them", () => {
    expect(
      resolveSpecialSeasonGroups(aotContext(aotLiveMedia), AOT_COURS),
    ).toEqual([
      {
        kind: "finale",
        anilistIds: [146984, 162314],
        label: "The Final Chapters",
      },
      {
        kind: "specials",
        anilistIds: [20691, 18397, 20811],
        label: "Specials",
      },
    ]);
  });

  it("finds the same finale offline from Fribb and consecutive TMDB season-0 episodes", () => {
    const [finale] = resolveSpecialSeasonGroups(aotContext(), AOT_COURS);
    expect(finale).toEqual({
      kind: "finale",
      anilistIds: [146984, 162314],
      label: null,
    });
  });

  it("leaves no finale when the last cour has no special sequel", () => {
    const groups = resolveSpecialSeasonGroups(
      aotContext(),
      AOT_COURS.slice(0, 5),
    );
    expect(groups.map((group) => group.kind)).toEqual(["specials"]);
    expect(groups[0]?.anilistIds).toContain(146984);
  });

  it("returns nothing for a show without specials", () => {
    expect(
      resolveSpecialSeasonGroups(
        { mappings: {}, fribbRows: [], tmdbShowId: 46298 },
        [11061],
      ),
    ).toEqual([]);
  });
});

describe("resolveSpecialSequelChain", () => {
  it("stops when relations say there is no further special", () => {
    expect(resolveSpecialSequelChain(aotContext(aotLiveMedia), 146984)).toEqual(
      [162314],
    );
    expect(resolveSpecialSequelChain(aotContext(aotLiveMedia), 162314)).toEqual(
      [],
    );
  });
});

describe("deriveSpecialGroupLabel", () => {
  it("strips the franchise title and part markers", () => {
    expect(
      deriveSpecialGroupLabel(
        [["The Final Chapters Special (1)", "The Final Chapters Special (2)"]],
        ["Attack on Titan"],
      ),
    ).toBe("The Final Chapters");
    expect(
      deriveSpecialGroupLabel(
        [
          [
            "Kizumonogatari Part 1: Tekketsu",
            "Kizumonogatari Part 2: Nekketsu",
          ],
        ],
        ["Bakemonogatari"],
      ),
    ).toBe("Kizumonogatari");
  });

  it("gives up when titles only repeat the franchise name", () => {
    expect(
      deriveSpecialGroupLabel(
        [["Attack on Titan", "Attack on Titan"]],
        ["Attack on Titan"],
      ),
    ).toBeNull();
    expect(deriveSpecialGroupLabel([[null, "Special 2"]], [])).toBeNull();
  });
});

describe("mapping segment specials", () => {
  it("flags specials by Fribb type and appends the season-0 sequel chain", () => {
    const segments = extendMappingSegmentsWithSpecialChain(
      tagSpecialMappingSegments(
        [
          { startEpisode: 17, endEpisode: 28, anilistMediaId: 131681 },
          { startEpisode: 29, endEpisode: 29, anilistMediaId: 146984 },
        ],
        aotFribbRows,
      ),
      aotContext(),
    );

    expect(segments).toEqual([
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
    ]);
  });

  it("expands AniBridge season-0 ranges", () => {
    expect(
      tmdbZeroSeasonCoordsForAnilist(
        aotAniBridgeMappings,
        AOT_TMDB_SHOW_ID,
        18397,
      ),
    ).toEqual([
      { tmdbEpisodeNumber: 7, anilistEpisodeNumber: 1 },
      { tmdbEpisodeNumber: 13, anilistEpisodeNumber: 2 },
      { tmdbEpisodeNumber: 14, anilistEpisodeNumber: 3 },
    ]);
  });
});
