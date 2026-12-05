import { describe, expect, it, vi } from "vitest";
import {
  collectEpisodeAnilistIds,
  lookupAnilistEpisodeAsset,
  entrySeasonMetadata,
  collapseSeasonSummariesForTmdb,
  groupFranchiseSeasonsByTmdb,
} from "@/lib/anilist-franchise-display";
import { buildAniListTvMediaStubFromTmdb } from "@/lib/anilist-tv-stub";
import type { Episode, TvShowDetails } from "@/lib/domain/typings";
import { formatCourSelectLabel } from "@/lib/anime/tmdb-anilist-map";
vi.mock("server-only", () => ({}));
const episode = (
  id: number,
  relative: number,
  displayed: number,
  date = "",
): Episode => ({
  id: id * 10000 + displayed,
  name: `Episode ${displayed}`,
  episode_number: displayed,
  sourceAnilistId: id,
  sourceEpisodeNumber: relative,
  air_date: date,
  overview: "",
  still_path: null,
  runtime: null,
  vote_average: 0,
  vote_count: 0,
});

describe("Thread A season grouping and entry metadata", () => {
  it("looks up later cours by their entry and relative episode, never the route entry", () => {
    const ep = episode(104578, 1, 13);
    const assets = {
      16498: { 1: "To You, 2,000 Years Later" },
      104578: { 1: "The Town Where Everything Began" },
    };
    expect(lookupAnilistEpisodeAsset(assets, ep)).toBe(
      "The Town Where Everything Began",
    );
    expect(lookupAnilistEpisodeAsset({ 16498: assets[16498] }, ep)).toBeNull();
    expect(lookupAnilistEpisodeAsset(assets, {})).toBeNull();
    expect(collectEpisodeAnilistIds([ep, ep, episode(131681, 1, 17)])).toEqual([
      104578, 131681,
    ]);
  });
  it("uses the actual first episode date and each entry's own synopsis", () => {
    expect(
      entrySeasonMetadata({ description: "Second cour synopsis" }, [
        episode(104578, 1, 13, "2019-04-29"),
      ]),
    ).toEqual({ overview: "Second cour synopsis", air_date: "2019-04-29" });
    expect(entrySeasonMetadata({}, [])).toEqual({
      overview: "",
      air_date: null,
    });
  });
  it("does not copy the season/show blurb or fabricate January 1 in a Fribb stub", () => {
    const show = {
      name: "Jujutsu Kaisen",
      first_air_date: "2020-10-03",
      overview: "Show blurb",
      seasons: [
        {
          season_number: 2,
          overview: "Shared blurb",
          air_date: "2023-07-06",
          episode_count: 23,
        },
      ],
    } as TvShowDetails;
    const stub = buildAniListTvMediaStubFromTmdb(145064, show, {
      anilist_id: 145064,
      season: { tmdb: 2 },
    });
    expect(stub.description).toBeNull();
    expect(stub.startDate).toBeNull();
    expect(
      entrySeasonMetadata(stub, [episode(145064, 1, 1, "2023-07-06")]).air_date,
    ).toBe("2023-07-06");
  });
  it("collapses AoT's six regular entries into four season summaries", () => {
    const ids = [16498, 20958, 99147, 104578, 110277, 131681];
    const seasons = ids.map((anilistId, index) => ({
      anilistId,
      seasonNumber: index + 1,
    }));
    const mapping = Object.fromEntries(
      ids.map((id, index) => [
        id,
        { tv: 1429, season: [1, 2, 3, 3, 4, 4][index] },
      ]),
    );
    const groups = groupFranchiseSeasonsByTmdb(seasons, mapping, 1429)!;
    const summaries = collapseSeasonSummariesForTmdb({
      franchiseSeasons: seasons,
      groupedSeasons: groups,
      seasonsByAnilistId: new Map(ids.map((id) => [id, { id }])),
      buildSeason: (media, season) => ({
        id: media.id,
        season_number: season,
        name: `Season ${season}`,
        episode_count: 12,
        air_date: null,
        overview: "",
        poster_path: null,
      }),
    });
    expect(summaries.map((s) => s.name)).toEqual([
      "Season 1",
      "Season 2",
      "Season 3",
      "Season 4",
    ]);
    expect(groups[2]?.anilistIds).toEqual([99147, 104578]);
    expect(
      formatCourSelectLabel(
        { startEpisode: 13, endEpisode: 22, anilistMediaId: 104578 },
        1,
        { besideTmdbSeasons: true },
      ),
    ).toBe("Part 2 · 10 eps");
  });
});

const fixture = vi.hoisted(() => {
  const ids = [16498, 20958, 99147, 104578, 110277, 131681, 146984, 162314];
  const numbers = [1, 2, 3, 3, 4, 4, 4, 4];
  const counts = [25, 12, 12, 10, 16, 12, 1, 1];
  const offsets = [0, 0, 0, 12, 0, 16, 28, 29];
  const rows = ids.map((id, i) => ({
    anilist_id: id,
    themoviedb_id: { tv: 1429 },
    season: { tmdb: numbers[i] },
    episode_offset: { tmdb: offsets[i] },
    type: i >= 6 ? "SPECIAL" : "TV",
  }));
  const media = ids.map((id, i) => ({
    id,
    type: "ANIME" as const,
    title: { english: "Attack on Titan" },
    episodes: counts[i],
    format: rows[i]!.type,
    description: `Entry ${id} overview`,
  }));
  const franchise = {
    rootAnilistId: 16498,
    entryAnilistId: 16498,
    seasons: ids
      .slice(0, 6)
      .map((anilistId, i) => ({ anilistId, seasonNumber: i + 1 })),
  };
  const resolved = {
    routeSlug: "16498",
    root: media[0],
    entry: media[0],
    franchise,
    seasonsByAnilistId: new Map(media.map((m) => [m.id, m])),
  };
  const mappings = {
    "tmdb_show:1429:s1": { "anilist:16498": { "1-25": "1-25" } },
    "tmdb_show:1429:s2": { "anilist:20958": { "1-12": "1-12" } },
    "tmdb_show:1429:s3": {
      "anilist:99147": { "1-12": "1-12" },
      "anilist:104578": { "13-22": "1-10" },
    },
    "tmdb_show:1429:s4": {
      "anilist:110277": { "1-16": "1-16" },
      "anilist:131681": { "17-28": "1-12" },
      "anilist:146984": { "29": "1" },
      "anilist:162314": { "30": "1" },
    },
  };
  return { ids, numbers, counts, rows, resolved, mappings };
});
vi.mock("@/lib/fribb-mapping", () => ({
  getFribbAnimeList: async () => fixture.rows,
  getFribbMapping: async () =>
    Object.fromEntries(
      fixture.ids.map((id, i) => [
        id,
        { tv: 1429, season: fixture.numbers[i] },
      ]),
    ),
}));
vi.mock("@/lib/anime/anibridge-mappings", () => ({
  getAniBridgeMappings: async () => fixture.mappings,
}));
vi.mock("@/lib/anilist-tv-tmdb-enrich", () => ({
  resolveAnilistTmdbTvIdForEnrichment: async () => 1429,
  enrichAnilistTvDetailsWithTmdb: async (details: unknown) => details,
}));
vi.mock("@/lib/anilist-graphql", () => ({
  fetchAniListGraphql: () => {
    throw new Error("Unexpected AniList GraphQL request");
  },
  isAnilistUnavailableError: () => false,
  isAniListNotFound: () => false,
}));
vi.mock("@/lib/anilist-tv-fallback", () => ({
  buildResolvedAniListTvShowFromFribb: async () => fixture.resolved,
  fetchTmdbTvShowShell: async () => ({
    seasons: [1, 2, 3, 4].map((season_number, i) => ({
      id: i + 1,
      name: `Season ${season_number}`,
      season_number,
      episode_count: [25, 12, 22, 30][i],
      air_date: null,
      overview: "TMDB shared overview",
      poster_path: null,
    })),
  }),
  fetchTmdbSeasonShell: async (_id: number, season: number) => ({
    id: season,
    season_number: season,
    name: `Season ${season}`,
    overview: "TMDB shared overview",
    episodes: Array.from(
      { length: [0, 25, 12, 22, 30][season] ?? 0 },
      (_, i) => ({
        id: season * 100 + i,
        episode_number: i + 1,
        name:
          season === 3 && i === 12
            ? "The Town Where Everything Began"
            : `Title ${season}-${i + 1}`,
        overview: "Episode overview",
        air_date: season === 3 && i >= 12 ? "2019-04-29" : "2018-07-23",
        still_path: `/season-${season}-${i + 1}.jpg`,
        runtime: 24,
        vote_count: 0,
        vote_average: 0,
      }),
    ),
  }),
}));
import {
  getCachedAnilistTvShowDetail,
  getCachedAnilistTvSeasonDetails,
} from "@/lib/anilist-tv-detail";

it("serves grouped headers and all S3/S4 entries through the actual detail endpoints without GraphQL", async () => {
  const details = await getCachedAnilistTvShowDetail("anilist-16498");
  expect(details?.number_of_seasons).toBe(4);
  expect(details?.seasons?.map((s) => s.season_number)).toEqual([1, 2, 3, 4]);
  const season3 = await getCachedAnilistTvSeasonDetails("anilist-16498", 3);
  expect(season3?.episodes).toHaveLength(22);
  expect(season3?.episodes[12]).toMatchObject({
    sourceAnilistId: 104578,
    sourceEpisodeNumber: 1,
    name: "The Town Where Everything Began",
    air_date: "2019-04-29",
    still_path: "/season-3-13.jpg",
  });
  expect(season3).toMatchObject({
    entryMetadata: {
      104578: { overview: "Entry 104578 overview", air_date: "2019-04-29" },
    },
  });
  const season4 = await getCachedAnilistTvSeasonDetails("anilist-16498", 4);
  expect(season4?.episodes).toHaveLength(30);
  expect(season4?.episodes[28]).toMatchObject({
    sourceAnilistId: 146984,
    sourceEpisodeNumber: 1,
    isSpecial: true,
  });
  expect(season4?.episodes[29]).toMatchObject({
    sourceAnilistId: 162314,
    sourceEpisodeNumber: 1,
    isSpecial: true,
  });
});
