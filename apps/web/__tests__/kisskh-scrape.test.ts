import { describe, expect, it } from "vitest";

import { getKisskhKey } from "@/lib/scrape/providers/kisskh-kkey";
import {
  parseKisskhReleaseYear,
  pickKisskhDrama,
  pickKisskhEpisode,
  pickKisskhSearchHits,
} from "@/lib/scrape/providers/kisskh-match";

describe("kisskh matching", () => {
  const hits = [
    { id: 7817, title: "Dangerous Romance" },
    { id: 11511, title: "Dangerous Younger Cousin" },
  ];

  it("keeps exact title matches only", () => {
    expect(pickKisskhSearchHits(hits, "Dangerous Younger Cousin")).toEqual([
      { id: 11511, title: "Dangerous Younger Cousin" },
    ]);
    expect(pickKisskhSearchHits(hits, "Dangerous")).toEqual([]);
  });

  it("requires the requested season's listing for later TV seasons", () => {
    const seasons = [
      { id: 150, title: "Kingdom" },
      { id: 149, title: "Kingdom: Season 2" },
      { id: 151, title: "Kingdom: Season 20" },
    ];
    expect(pickKisskhSearchHits(seasons, "Kingdom", 2)).toEqual([seasons[1]]);
    expect(pickKisskhSearchHits(seasons, "Kingdom", 3)).toEqual([]);
  });

  it("treats the catalog placeholder as unknown without accepting duplicates", () => {
    const releaseYear = parseKisskhReleaseYear("2021-08-21T13:30:09");
    const movie = {
      id: 1995,
      title: "Parasite",
      type: "Movie",
      episodes: [],
      releaseYear,
    };
    expect(releaseYear).toBeNull();
    expect(parseKisskhReleaseYear("2021-08-22")).toBe(2021);
    expect(pickKisskhDrama([movie], "movie", { year: "2019" })).toBe(movie);
    expect(
      pickKisskhDrama([movie, { ...movie, id: 2 }], "movie", { year: "2019" }),
    ).toBeNull();
  });

  it("prefers a movie listing for movies and a series listing for tv", () => {
    const dramas = [
      {
        id: 1,
        title: "Dangerous Younger Cousin",
        type: "TV",
        episodes: [{ id: 10, number: 1 }],
      },
      {
        id: 11511,
        title: "Dangerous Younger Cousin",
        type: "Movie",
        episodes: [{ id: 192888, number: 1 }],
      },
    ];

    expect(pickKisskhDrama(dramas, "movie")?.id).toBe(11511);
    expect(pickKisskhDrama(dramas, "tv")?.id).toBe(1);
  });

  it("selects episode 1 for movies and the requested episode for tv", () => {
    const singleMovieEpisode = [{ id: 192888, number: 1 }];

    expect(
      pickKisskhEpisode(singleMovieEpisode, { mediaType: "movie" })?.id,
    ).toBe(192888);
    expect(
      pickKisskhEpisode(
        [
          { id: 20, number: 2 },
          { id: 192888, number: 1 },
        ],
        { mediaType: "movie" },
      ),
    ).toBeNull();
    expect(
      pickKisskhEpisode(
        [
          { id: 20, number: 2 },
          { id: 192888, number: 1 },
        ],
        { mediaType: "tv", episodeNumber: 2 },
      )?.id,
    ).toBe(20);
    expect(
      pickKisskhEpisode(singleMovieEpisode, {
        mediaType: "tv",
        episodeNumber: 3,
      }),
    ).toBeNull();
  });

  it("rejects a TVSeries match for a movie request (Animals regression)", () => {
    const animalsSeries = [
      {
        id: 5658,
        title: "Animals",
        type: "TVSeries",
        releaseYear: 2022,
        episodes: [
          { id: 100109, number: 1 },
          { id: 100108, number: 2 },
        ],
      },
    ];

    // Type mismatch alone must fail, even without a year hint.
    expect(pickKisskhDrama(animalsSeries, "movie")).toBeNull();
    // And with the TMDB year (2026) it must still fail.
    expect(
      pickKisskhDrama(animalsSeries, "movie", { year: "2026" }),
    ).toBeNull();
    // Multi-episode entries must never satisfy a movie request.
    expect(
      pickKisskhEpisode(animalsSeries[0]!.episodes, { mediaType: "movie" }),
    ).toBeNull();
  });

  it("rejects a same-title movie whose year is far off", () => {
    const dramas = [
      {
        id: 5658,
        title: "Animals",
        type: "Movie",
        releaseYear: 2022,
        episodes: [{ id: 1, number: 1 }],
      },
    ];

    expect(pickKisskhDrama(dramas, "movie", { year: "2026" })).toBeNull();
    expect(pickKisskhDrama(dramas, "movie", { year: "2022" })?.id).toBe(5658);
    expect(pickKisskhDrama(dramas, "movie")?.id).toBe(5658);
  });
});

describe("kisskh kkey", () => {
  it("matches the player cipher for a known episode id", () => {
    expect(getKisskhKey({ id: 192888, subOrVid: "vid" })).toBe(
      "84643DA1CCD3EE7E9108A733CB0907401ED59D2E340C7CE4FC786C8309E000D0CC37C109C7760E6D17EB5633E6441FE4504CD100610CA0D5E4BB8B3F73C63D6D1A3A87C4794D10634A95D1B323A351B57749FC2AE69F69643356811DE18466A4B8FD31DFAC871D6D0F8D15BDC35CE8489059B092214EBA43A0216676535CCF68",
    );
  });
});
