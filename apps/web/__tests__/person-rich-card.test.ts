import {
  personBiographyFillsCard,
  personHasRichCard,
} from "@/lib/search/person-rich-card";
import { describe, expect, it } from "vitest";

const credit = (poster: string | null, backdrop: string | null = null) => ({
  poster_path: poster,
  backdrop_path: backdrop,
});

describe("personHasRichCard", () => {
  it("accepts a portrait, a backdrop, and two illustrated credits", () => {
    expect(
      personHasRichCard({
        profile_path: "/face.jpg",
        known_for: [
          credit("/poster-a.jpg", "/backdrop-a.jpg"),
          credit("/poster-b.jpg"),
        ],
      }),
    ).toBe(true);
  });

  it("rejects a profile that cannot fill the known-for row", () => {
    expect(
      personHasRichCard({
        profile_path: "/face.jpg",
        known_for: [credit("/poster-a.jpg", "/backdrop-a.jpg")],
      }),
    ).toBe(false);
  });

  it("rejects credits that have no backdrop to sit behind the card", () => {
    expect(
      personHasRichCard({
        profile_path: "/face.jpg",
        known_for: [credit("/poster-a.jpg"), credit("/poster-b.jpg")],
      }),
    ).toBe(false);
  });

  it("accepts a biography long enough to fill the profile card", () => {
    expect(personBiographyFillsCard("x".repeat(80))).toBe(true);
    expect(personBiographyFillsCard("  short note  ")).toBe(false);
    expect(personBiographyFillsCard(null)).toBe(false);
  });

  it("rejects a card with no portrait", () => {
    expect(
      personHasRichCard({
        profile_path: null,
        known_for: [
          credit("/poster-a.jpg", "/backdrop-a.jpg"),
          credit("/poster-b.jpg", "/backdrop-b.jpg"),
        ],
      }),
    ).toBe(false);
  });
});
