import { describe, expect, it } from "vitest";
import { tvSeasonLabel, tvSeasonSubtitle } from "@/lib/tv-season-label";

describe("TMDB season labels", () => {
  it.each([
    ["Stranger Things", 1, "Season 1", null],
    ["Stranger Things", 2, "Stranger Things 2", null],
    ["Stranger Things", 5, "Stranger Things 5", null],
    ["American Horror Story", 1, "Murder House", "Murder House"],
    ["American Horror Story", 2, "Asylum", "Asylum"],
    ["American Horror Story", 13, "13", "13"],
    ["Avatar: The Last Airbender", 1, "Book One: Water", "Book One: Water"],
    ["Avatar: The Last Airbender", 2, "Book Two: Earth", "Book Two: Earth"],
    ["Game of Thrones", 8, "Season 8", null],
    ["Black Mirror", 7, "Season 7", null],
    ["Arcane", 2, "Season 2", null],
    ["Arcane", 0, "Specials", null],
    ["Example", 0, "Season 0", null],
    ["Example", 0, "Behind the Scenes", "Behind the Scenes"],
    ["Example", 1, "", null],
    ["Example", 1, null, null],
    ["Stranger Things", 2, "  stranger   things 2  ", null],
    ["Example", 2, " SEASON  2 ", null],
  ])(
    "%s season %i separates its number from %s",
    (show, number, name, subtitle) => {
      expect(tvSeasonLabel(number)).toBe(
        number === 0 ? "Specials" : `Season ${number}`,
      );
      expect(tvSeasonSubtitle(number, name, show)).toBe(subtitle);
    },
  );
});
