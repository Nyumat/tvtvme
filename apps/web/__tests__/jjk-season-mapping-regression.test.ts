import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AniBridgeSeasonMappings } from "@/lib/anime/anibridge-season-segments";
import type { FribbAnimeRow } from "@/lib/fribb-core";

vi.mock("@/lib/cache/coalescing-memory-cache", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/lib/cache/coalescing-memory-cache")
    >();
  return {
    ...actual,
    getCoalescingMemoryCache: () =>
      new actual.CoalescingMemoryCache({ ttlMs: 0 }),
  };
});

vi.mock("@/lib/anime/resolve-season-segments", () => ({
  resolveSeasonSegments: vi.fn(),
}));
vi.mock("@/lib/anime/anibridge-mappings", () => ({
  getAniBridgeMappings: vi.fn(),
}));
vi.mock("@/lib/fribb-mapping", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/fribb-mapping")>()),
  getFribbAnimeList: vi.fn(),
}));
vi.mock("@/utils/anilist-helpers", () => ({
  fetchAnilistId: vi.fn(() => {
    throw new Error("Unexpected AniList search");
  }),
  getSearchTitle: vi.fn(() => {
    throw new Error("Unexpected heuristic");
  }),
  isAnime: vi.fn(),
}));
vi.mock("@/lib/anilist-franchise", () => ({
  resolveAniListFranchise: vi.fn(),
}));

import { resolveMapResponse } from "@/lib/server/map-resolver";
import { resolveSeasonSegments } from "@/lib/anime/resolve-season-segments";
import { mergeBundledSeasonSegments } from "@/lib/anime/season-segment-merge";
import { getAniBridgeMappings } from "@/lib/anime/anibridge-mappings";
import { getFribbAnimeList } from "@/lib/fribb-mapping";
import {
  resolveFribbTmdbFranchiseSeasonIds,
  slotFribbOnlySeasons,
} from "@/lib/anilist-franchise-fallback";
import { buildAnilistDisplaySeasonEpisodes } from "@/lib/anime/anilist-display-seasons";
import { collectAniBridgeAnilistIdsForTmdbShow } from "@/lib/anime/anibridge-season-segments";

// Test the bundled conflicting mappings rather than idealized JJK data.
const mappings: AniBridgeSeasonMappings = JSON.parse(
  readFileSync(resolve("data/anime-mappings/mappings.min.json"), "utf8"),
);
const rows = (
  JSON.parse(
    readFileSync(resolve("data/anime-mappings/anime-list-mini.json"), "utf8"),
  ) as FribbAnimeRow[]
).filter((row) => typeof row.anilist_id === "number" && row.anilist_id > 0);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getAniBridgeMappings).mockResolvedValue(mappings);
  vi.mocked(getFribbAnimeList).mockResolvedValue(rows);
  vi.mocked(resolveSeasonSegments).mockImplementation(async (input) => ({
    ...mergeBundledSeasonSegments({ ...input, mappings, fribbRows: rows }),
    useTmdbSeasonDisplay: false,
  }));
});

describe("JJK canonical TMDB mapping and display", () => {
  it("orders cours by TMDB episode ranges instead of stale Fribb seasons", async () => {
    // 209895 (Culling Game part 2) is in Fribb before AniBridge maps it.
    expect(await resolveFribbTmdbFranchiseSeasonIds(113415)).toEqual([
      113415, 145064, 172463, 209895,
    ]);
  });
  it("slots a cour AniBridge has not mapped yet after its Fribb predecessor", () => {
    const row = (anilist_id: number, tmdb: number, offset?: number) =>
      ({
        anilist_id,
        themoviedb_id: { tv: 1 },
        season: { tmdb },
        ...(offset === undefined ? {} : { episode_offset: { tmdb: offset } }),
      }) as FribbAnimeRow;
    const rows = [row(1, 1), row(2, 2), row(3, 1, 47), row(4, 1, 59)];
    // Fribb order puts the stale season-2 cour last.
    expect(slotFribbOnlySeasons([1, 2, 3], [1, 3, 4, 2], rows)).toEqual([
      1, 2, 3, 4,
    ]);
    expect(slotFribbOnlySeasons([2, 3], [1, 3, 2], rows)).toEqual([1, 2, 3]);
  });
  it("sorts shuffled target keys by episode range", () => {
    expect(
      collectAniBridgeAnilistIdsForTmdbShow(
        {
          "tmdb_show:1:s1": {
            "anilist:30": { "48-59": "1-12" },
            "anilist:10": { "1-24": "1-24" },
            "anilist:20": { "25-47": "1-23" },
          },
        },
        1,
      ),
    ).toEqual([10, 20, 30]);
  });
  it("shows 23 unique 2023 episodes with canonical S1 coordinates", () => {
    const episodes = buildAnilistDisplaySeasonEpisodes({
      anilistId: 145064,
      tmdbShowId: 95479,
      mappings,
      fribbRows: rows,
      franchiseSeasons: [113415, 145064, 172463].map((anilistId, index) => ({
        anilistId,
        seasonNumber: index + 1,
      })),
      seasonsByAnilistId: new Map([[145064, { id: 145064, episodes: 23 }]]),
      buildEpisodes: () => [],
      maxEpisodeByTmdbSeason: new Map([
        [1, 59],
        [2, null],
      ]),
    });
    expect(episodes).toHaveLength(23);
    expect(episodes.map((e) => e.sourceEpisodeNumber)).toEqual(
      Array.from({ length: 23 }, (_, i) => i + 1),
    );
    expect(episodes.every((e) => e.sourceTmdbSeasonNumber === 1)).toBe(true);
    expect(episodes[0].sourceTmdbEpisodeNumber).toBe(25);
    expect(episodes[22].sourceTmdbEpisodeNumber).toBe(47);
  });
  it.each([1, 2, 3])(
    "validates season %i before bundled mappings or AniList",
    async (seasonNumber) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string | URL | Request) => {
          const path = new URL(String(input)).pathname;
          if (path === "/3/tv/95479")
            return new Response(
              JSON.stringify({
                id: 95479,
                name: "JUJUTSU KAISEN",
                seasons: [{ season_number: 1 }],
              }),
            );
          if (path === "/3/tv/95479/season/1")
            return new Response(
              JSON.stringify({
                season_number: 1,
                episode_count: 59,
                episodes: [],
              }),
            );
          if (path === `/3/tv/95479/season/${seasonNumber}`)
            return new Response("{}", { status: 404 });
          throw new Error("Unexpected external call");
        }),
      );
      try {
        const result = await resolveMapResponse({
          showId: 95479,
          seasonNumber,
          debug: false,
        });
        expect(result.segments.map((s) => s.anilistMediaId)).toEqual(
          seasonNumber === 1 ? [113415, 145064, 172463, 209895] : [],
        );
        expect(result.source).toBe(
          seasonNumber === 1 ? "anibridge" : "tmdb season unavailable",
        );
        expect(fetch).toHaveBeenCalledTimes(2);
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );
});

describe("AoT map barometer", () => {
  it.each([
    [3, [99147, 104578], 22],
    [4, [110277, 131681, 146984, 162314], 30],
  ] as const)(
    "keeps season %i cours and specials",
    async (seasonNumber, ids, end) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string | URL | Request) => {
          const path = new URL(String(input)).pathname;
          if (path === "/3/tv/1429")
            return new Response(
              JSON.stringify({
                id: 1429,
                seasons: [{ season_number: 3 }, { season_number: 4 }],
              }),
            );
          if (path === `/3/tv/1429/season/${seasonNumber}`)
            return new Response(
              JSON.stringify({ season_number: seasonNumber, episodes: [] }),
            );
          throw new Error("Unexpected external call");
        }),
      );
      try {
        const result = await resolveMapResponse({
          showId: 1429,
          seasonNumber,
          debug: false,
        });
        expect(result.segments.map((s) => s.anilistMediaId)).toEqual(ids);
        expect(result.segments.at(-1)?.endEpisode).toBe(end);
        if (seasonNumber === 4)
          expect(result.segments.slice(-2)).toEqual([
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
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );
});
