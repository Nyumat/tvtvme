import { describe, expect, it, vi } from "vitest";

import { applyMoviSubtitlePreference } from "@/lib/playback/movi-subtitle-preference";
import {
  pickTrackIndexByLanguage,
  trackMatchesLanguage,
} from "@/lib/playback/track-matching";
import type { MoviPlayerElement } from "@/lib/player/player-element";

describe("English subtitle language ranking", () => {
  it.each([
    "English",
    "en",
    "eng",
    "en-US",
    "en_CA",
    "English (CC)",
    "English · Provider",
  ])("matches the complete English token in %s", (lang) => {
    expect(trackMatchesLanguage({ lang }, "english")).toBe(true);
    expect(trackMatchesLanguage({ lang }, "en")).toBe(true);
    expect(trackMatchesLanguage({ lang }, "eng")).toBe(true);
  });

  it.each([
    "French",
    "Bengali",
    "Chinese",
    "Danish",
    "Denglish",
    "Engrish",
    "enochian",
  ])("does not match English from a substring of %s", (lang) => {
    for (const preferred of ["en", "eng", "english"]) {
      expect(trackMatchesLanguage({ lang }, preferred)).toBe(false);
    }
  });

  it.each([
    "Chinese / English",
    "English + Chinese",
    "zh-Hans / en",
    "English & Vietnamese",
    "English / French",
    "中文 English",
    "English (bilingual)",
  ])(
    "ranks English-only ahead of %s even when the combined track is tagged en",
    (label) => {
      expect(
        pickTrackIndexByLanguage(
          [
            { lang: "en", label },
            { lang: "en-CA", label: "English (CC)" },
          ],
          "english",
        ),
      ).toBe(1);
    },
  );

  it.each(["English Hi2", "English SDH", "English HI"])(
    "keeps a hearing-impaired English track eligible (%s)",
    (lang) => {
      expect(trackMatchesLanguage({ lang }, "english")).toBe(true);
      expect(
        pickTrackIndexByLanguage([{ lang }, { lang: "English" }], "english"),
      ).toBe(1);
    },
  );

  it("does not select a combined English label, including a saved one", () => {
    expect(
      pickTrackIndexByLanguage([{ lang: "Chinese + English" }], "english"),
    ).toBeNull();
    expect(trackMatchesLanguage({ lang: "Chinese + English" }, "english")).toBe(
      false,
    );
    expect(
      pickTrackIndexByLanguage(
        [
          { lang: "Chinese + English" },
          { lang: "English Hi2" },
          { lang: "English" },
        ],
        "Chinese + English",
      ),
    ).toBe(2);
  });

  it("keeps stable ties and no-match semantics", () => {
    expect(
      pickTrackIndexByLanguage([{ lang: "French" }, { lang: "Chinese" }], "en"),
    ).toBeNull();
    expect(
      pickTrackIndexByLanguage([{ lang: "en" }, { lang: "eng" }], "english"),
    ).toBe(0);
    expect(pickTrackIndexByLanguage([{ lang: "English" }], null)).toBeNull();
  });

  it("selects an English-only external track by stable id", async () => {
    const selectExternalSubtitle = vi.fn(async () => true);
    const player = {
      getSubtitleLangs: () => [
        { id: "bilingual", lang: "en", label: "Chinese / English" },
        { id: "english-only", lang: "eng", label: "English" },
      ],
      selectExternalSubtitle,
    } as unknown as MoviPlayerElement;

    expect(await applyMoviSubtitlePreference(player, "english")).toBe(true);
    expect(selectExternalSubtitle).toHaveBeenCalledTimes(1);
    expect(selectExternalSubtitle).toHaveBeenCalledWith("english-only");
  });

  it("selects English-only muxed captions ahead of combined labels", async () => {
    const selectSubtitleTrack = vi.fn(async () => true);
    const player = {
      getSubtitleTracks: () => [
        { id: 0, language: "en", label: "English + Chinese" },
        { id: 1, language: "eng", label: "English" },
      ],
      selectSubtitleTrack,
    } as unknown as MoviPlayerElement;

    expect(await applyMoviSubtitlePreference(player, "en")).toBe(true);
    expect(selectSubtitleTrack).toHaveBeenCalledTimes(1);
    expect(selectSubtitleTrack).toHaveBeenCalledWith(1);
  });
});
