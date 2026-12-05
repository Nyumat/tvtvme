import { describe, expect, it } from "vitest";
import type { CanonicalMediaCard } from "@/lib/domain/typings";
import { rankSearchMediaResults } from "@/lib/search/merge-search-media";

const card = (
  id: number,
  title: string,
  popularity: number,
): CanonicalMediaCard => ({
  id,
  title,
  popularity,
  media_type: "tv",
  href: `/tvshows/${id}`,
});

describe("search ranking", () => {
  it("ranks Friends ahead of anime without TMDB popularity", () => {
    const friends = card(1, "Friends", 100);
    const anime = card(2, "One Week Friends", 0);
    expect(rankSearchMediaResults([anime, friends], "friends")).toEqual([
      friends,
      anime,
    ]);
  });
  it("ranks popular partial matches above obscure exact matches", () => {
    const obscure = card(1, "Friends", 0.1);
    const benefits = card(2, "Friends with Benefits", 50);
    const sitcom = card(3, "Friends", 100);
    const reunion = card(4, "Friends: The Reunion", 30);
    expect(
      rankSearchMediaResults([obscure, benefits, sitcom, reunion], "friends"),
    ).toEqual([sitcom, benefits, reunion, obscure]);
  });
  it("ranks popular substring matches above less popular prefix matches", () => {
    const prefix = card(1, "Friends Forever", 1);
    const substring = card(2, "Just Friends", 80);
    expect(rankSearchMediaResults([prefix, substring], "friends")).toEqual([
      substring,
      prefix,
    ]);
  });
  it("uses popularity to order equally relevant matches from the same source", () => {
    const obscure = card(1, "Friends", 2);
    const popular = card(2, "Friends", 100);
    expect(rankSearchMediaResults([obscure, popular], "friends")).toEqual([
      popular,
      obscure,
    ]);
  });
  it("compares mapped anime and other results on the same popularity scale", () => {
    const popular = card(1, "Best Friends", 100);
    const obscure = card(2, "Old Friends", 1);
    const anime = card(3, "One Week Friends", 0);
    const lesserAnime = card(4, "Horse Friends", 5);
    expect(
      rankSearchMediaResults(
        [popular, obscure, anime, lesserAnime],
        "friends",
      )[0],
    ).toBe(popular);
  });
  it("uses non-Latin exact title matches to break popularity ties", () => {
    const exact = card(1, "朋友", 1);
    const partial = card(2, "朋友们", 1);
    expect(rankSearchMediaResults([partial, exact], "朋友")[0]).toBe(exact);
  });
});
