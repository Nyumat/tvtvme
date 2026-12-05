import { toPersonSearchResult } from "@/lib/search/to-person-search-result";
import type { Person } from "@/tmdb/models";
import { describe, expect, it } from "vitest";

const person = {
  id: 7,
  name: "Ada",
  profile_path: "/ada.jpg",
  adult: false,
  known_for_department: "Acting",
  gender: 1,
  popularity: 10,
  known_for: [
    {
      id: 1,
      media_type: "movie" as const,
      title: "Film",
      poster_path: "/poster.jpg",
      backdrop_path: "/back.jpg",
      popularity: 3,
      vote_average: 7.2,
      release_date: "2020-01-02",
      adult: false,
      overview: "",
      genre_ids: [],
      original_title: "Film",
      original_language: "en",
      video: false,
      vote_count: 1,
    },
    {
      id: 2,
      media_type: "tv" as const,
      name: "Show",
      poster_path: "/show.jpg",
      backdrop_path: "/show-back.jpg",
      popularity: 4,
      vote_average: 8,
      first_air_date: "2019-05-01",
      overview: "",
      origin_country: [],
      genre_ids: [],
      original_language: "en",
      vote_count: 1,
      original_name: "Show",
    },
  ],
} satisfies Person;

describe("toPersonSearchResult", () => {
  it("keeps the fields the profile card reads", () => {
    expect(toPersonSearchResult(person)).toEqual({
      id: 7,
      name: "Ada",
      profile_path: "/ada.jpg",
      known_for_department: "Acting",
      known_for: [
        {
          id: 1,
          title: "Film",
          poster_path: "/poster.jpg",
          backdrop_path: "/back.jpg",
          popularity: 3,
          vote_average: 7.2,
          release_date: "2020-01-02",
          media_type: "movie",
        },
        {
          id: 2,
          name: "Show",
          poster_path: "/show.jpg",
          backdrop_path: "/show-back.jpg",
          popularity: 4,
          vote_average: 8,
          first_air_date: "2019-05-01",
          media_type: "tv",
        },
      ],
    });
  });
});
