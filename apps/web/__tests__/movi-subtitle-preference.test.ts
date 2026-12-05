import { describe, expect, it, vi, beforeEach } from "vitest";

import {
  applyMoviSubtitlePreference,
  resolvePreferredSubtitleLang,
} from "@/lib/playback/movi-subtitle-preference";
import {
  updateTrackPreferences,
  resetTrackPreferencesForTests,
} from "@/lib/playback/track-preferences-storage";
import type { MoviPlayerElement } from "@/lib/player/player-element";

const scopeKey = "movie:42";

describe("resolvePreferredSubtitleLang", () => {
  beforeEach(() => {
    resetTrackPreferencesForTests();
  });

  it("uses saved subtitle preference when present", () => {
    updateTrackPreferences(scopeKey, {
      subtitleLang: "spanish",
      audioLang: null,
    });

    expect(
      resolvePreferredSubtitleLang(scopeKey, {
        preferEnglishSubtitles: true,
      }),
    ).toBe("spanish");
  });

  it("falls back to english when the setting is enabled", () => {
    expect(
      resolvePreferredSubtitleLang(scopeKey, {
        preferEnglishSubtitles: true,
      }),
    ).toBe("english");
  });

  it("prefers english subs for japanese audio preference", () => {
    expect(
      resolvePreferredSubtitleLang(scopeKey, {
        preferredAudioLang: "jpn",
      }),
    ).toBe("english");
  });
});

describe("applyMoviSubtitlePreference", () => {
  it("selects external scrape subtitles by stable id", async () => {
    const selectExternalSubtitle = vi.fn(async () => true);
    const selectSubtitleTrack = vi.fn(async () => true);

    const player = {
      getSubtitleLangs: () => [
        {
          id: "scrape-english-abc",
          lang: "English",
          label: "English · Provider",
          active: false,
        },
      ],
      getSubtitleTracks: () => [],
      selectExternalSubtitle,
      selectSubtitleTrack,
    } as unknown as MoviPlayerElement;

    await applyMoviSubtitlePreference(player, "english");

    expect(selectExternalSubtitle).toHaveBeenCalledWith("scrape-english-abc");
    expect(selectSubtitleTrack).not.toHaveBeenCalled();
  });

  it("uses the file's English track ahead of a catalog sidecar", async () => {
    const selectExternalSubtitle = vi.fn(async () => true);
    const selectSubtitleTrack = vi.fn(async () => true);

    const player = {
      getSubtitleLangs: () => [
        {
          id: "catalog-english",
          lang: "English",
          label: "English",
          active: false,
        },
      ],
      getSubtitleTracks: () => [
        { id: 7, language: "eng", label: "English Full" },
      ],
      selectExternalSubtitle,
      selectSubtitleTrack,
    } as unknown as MoviPlayerElement;

    await applyMoviSubtitlePreference(player, "english");

    expect(selectExternalSubtitle).toHaveBeenCalledWith(null);
    expect(selectSubtitleTrack).toHaveBeenCalledWith(7);
    expect(selectExternalSubtitle.mock.invocationCallOrder[0]).toBeLessThan(
      selectSubtitleTrack.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("keeps a catalog track when the file has no subtitle in that language", async () => {
    const selectExternalSubtitle = vi.fn(async () => true);
    const selectSubtitleTrack = vi.fn(async () => true);

    const player = {
      getSubtitleLangs: () => [
        {
          id: "catalog-spanish",
          lang: "Spanish",
          label: "Spanish",
          active: false,
        },
      ],
      getSubtitleTracks: () => [{ id: 7, language: "eng", label: "English" }],
      selectExternalSubtitle,
      selectSubtitleTrack,
    } as unknown as MoviPlayerElement;

    await applyMoviSubtitlePreference(player, "spanish", {
      closestEnglishTrackId: "catalog-spanish",
    });

    expect(selectExternalSubtitle).toHaveBeenCalledWith("catalog-spanish");
    expect(selectSubtitleTrack).not.toHaveBeenCalled();
  });

  it("uses the closest English catalog file when the file has no English track", async () => {
    const selectExternalSubtitle = vi.fn(async () => true);
    const selectSubtitleTrack = vi.fn(async () => true);

    const player = {
      getSubtitleLangs: () => [
        {
          id: "short-english",
          lang: "English",
          label: "English",
          active: false,
        },
        {
          id: "extended-english",
          lang: "en",
          label: "English",
          active: false,
        },
      ],
      getSubtitleTracks: () => [{ id: 3, language: "jpn", label: "Japanese" }],
      selectExternalSubtitle,
      selectSubtitleTrack,
    } as unknown as MoviPlayerElement;

    await applyMoviSubtitlePreference(player, "english", {
      closestEnglishTrackId: "extended-english",
    });

    expect(selectExternalSubtitle).toHaveBeenCalledWith("extended-english");
    expect(selectSubtitleTrack).not.toHaveBeenCalled();
  });

  it("selects muxed hls subtitles when no sidecars exist", async () => {
    const selectExternalSubtitle = vi.fn(async () => true);
    const selectSubtitleTrack = vi.fn(async () => true);

    const player = {
      getSubtitleLangs: () => [],
      getSubtitleTracks: () => [
        { id: 0, language: "eng", label: "English" },
        { id: 1, language: "jpn", label: "Japanese" },
      ],
      selectExternalSubtitle,
      selectSubtitleTrack,
    } as unknown as MoviPlayerElement;

    await applyMoviSubtitlePreference(player, "english");

    expect(selectExternalSubtitle).not.toHaveBeenCalled();
    expect(selectSubtitleTrack).toHaveBeenCalledWith(0);
  });

  it("turns subtitles off when preference is off", async () => {
    const selectExternalSubtitle = vi.fn(async () => true);
    const selectSubtitleTrack = vi.fn(async () => true);

    const player = {
      getSubtitleLangs: () => [
        {
          id: "scrape-english-abc",
          lang: "English",
          label: "English",
          active: true,
        },
      ],
      getSubtitleTracks: () => [{ id: 0, language: "eng", label: "English" }],
      selectExternalSubtitle,
      selectSubtitleTrack,
    } as unknown as MoviPlayerElement;

    await applyMoviSubtitlePreference(player, "off");

    expect(selectExternalSubtitle).toHaveBeenCalledWith(null);
    expect(selectSubtitleTrack).toHaveBeenCalledWith(null);
  });
});
