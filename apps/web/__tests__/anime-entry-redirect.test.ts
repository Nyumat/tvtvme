import { decideAnimeEntryRedirect } from "@/lib/server/anime-entry-redirect";
import { describe, expect, it } from "vitest";

describe("decideAnimeEntryRedirect", () => {
  it("sends Black Clover season 2 to the 2017 root", () => {
    expect(
      decideAnimeEntryRedirect(195604, false, {
        rootAnilistId: 97940,
        entrySeasonNumber: 2,
      }),
    ).toEqual({ href: "/anime/97940?season=2", checked: true });
  });

  it("does not redirect a bundled Fribb row", () => {
    expect(
      decideAnimeEntryRedirect(97940, true, {
        rootAnilistId: 1,
        entrySeasonNumber: 2,
      }),
    ).toEqual({ href: null, checked: true });
  });

  it("does not guess a root when the prequel walk failed", () => {
    expect(decideAnimeEntryRedirect(195604, false, undefined)).toEqual({
      href: null,
      checked: false,
    });
  });

  it("leaves a confirmed root on its own url", () => {
    expect(
      decideAnimeEntryRedirect(97940, false, {
        rootAnilistId: 97940,
        entrySeasonNumber: 1,
      }),
    ).toEqual({ href: null, checked: true });
  });
});
