import { describe, expect, it } from "vitest";
import {
  isHiddenAniListListing,
  isHiddenCatalogListing,
  omitHiddenCatalogListings,
  sanitizeCatalogPayload,
  tmdbListingKind,
} from "@/lib/catalog/hidden-catalog-listing";

describe("hidden catalog listings", () => {
  it("hides tmdb adult titles and unflagged erotic films", () => {
    expect(isHiddenCatalogListing({ adult: true, title: "Private Tape" })).toBe(
      true,
    );
    expect(
      isHiddenCatalogListing({
        adult: false,
        title: "Step Up Love Story: Love Forever",
        original_title: "映画版 ふたりエッチ ラブ・フォーエバー",
      }),
    ).toBe(true);
    expect(
      isHiddenCatalogListing({
        title: "Mashiro Asagiri × Rui Tsukimi: Futari Ecchi!",
        original_title: "朝霧ましろ・月見るい ふたりえっち！",
      }),
    ).toBe(true);
    expect(isHiddenCatalogListing({ title: "Erotic Ghost Story" })).toBe(true);
  });

  it("keeps mainstream titles and people", () => {
    expect(
      isHiddenCatalogListing({
        adult: false,
        title: "Step Up 2: The Streets",
        original_title: "Step Up 2: The Streets",
      }),
    ).toBe(false);
    expect(
      isHiddenCatalogListing({
        title: "えっちゃんのせんそう",
        original_title: "えっちゃんのせんそう",
      }),
    ).toBe(false);
    expect(isHiddenCatalogListing({ title: "Sex and the City" })).toBe(false);
    expect(
      isHiddenCatalogListing({
        media_type: "person",
        adult: true,
        name: "Adult Performer",
      }),
    ).toBe(false);
  });

  it("hides anilist adult and hentai entries", () => {
    expect(
      isHiddenAniListListing({
        isAdult: true,
        title: { english: "Example" },
      }),
    ).toBe(true);
    expect(
      isHiddenAniListListing({
        isAdult: false,
        title: { romaji: "Example" },
        genres: ["Hentai"],
      }),
    ).toBe(true);
    expect(
      isHiddenAniListListing({
        isAdult: false,
        title: { english: "Frieren" },
        genres: ["Adventure"],
      }),
    ).toBe(false);
  });

  it("drops hidden rows from list payloads and leaves detail payloads alone", () => {
    const visible = { id: 1, title: "Dune", adult: false };
    const hidden = {
      id: 438355,
      title: "Step Up Love Story: Love Forever",
      adult: false,
    };
    expect(omitHiddenCatalogListings([visible, hidden])).toEqual([visible]);
    expect(tmdbListingKind("/movie/438355")).toBe("none");
    expect(tmdbListingKind("movie/438355/recommendations")).toBe(
      "media-results",
    );
    expect(
      sanitizeCatalogPayload(
        { id: 438355, title: hidden.title, adult: false },
        "none",
      ),
    ).toEqual({ id: 438355, title: hidden.title, adult: false });
    expect(
      sanitizeCatalogPayload(
        {
          results: [
            visible,
            hidden,
            {
              media_type: "person",
              name: "Actor",
              known_for: [hidden, visible],
            },
          ],
        },
        "media-results",
      ),
    ).toEqual({
      results: [
        visible,
        {
          media_type: "person",
          name: "Actor",
          known_for: [visible],
        },
      ],
    });
  });
});
