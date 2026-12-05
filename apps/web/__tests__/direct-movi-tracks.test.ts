import { describe, expect, it, vi } from "vitest";

import {
  applyPreferredMoviTracks,
  directEnglishCatalogBody,
  englishCatalogPlayerSubtitles,
  muxedSubtitlesIncludeEnglish,
} from "@/lib/playback/direct-movi-tracks";

describe("applyPreferredMoviTracks", () => {
  it("waits until a demuxer publishes audio", () => {
    expect(applyPreferredMoviTracks({})).toBe("waiting");
  });

  it("selects the muxed English track when the default is Spanish", () => {
    const selectAudioTrack = vi.fn(() => true);
    const selectAudioLang = vi.fn(() => true);

    expect(
      applyPreferredMoviTracks({
        getAudioTracks: () => [
          { id: 1, language: "spa", label: "Español AC-3 2.0" },
          { id: 2, language: "eng", label: "Inglés AC-3 2.0" },
        ],
        selectAudioTrack,
        getAudioLangs: () => [],
        selectAudioLang,
      }),
    ).toBe("applied");

    expect(selectAudioTrack).toHaveBeenCalledWith(2);
    expect(selectAudioLang).not.toHaveBeenCalled();
  });

  it("keeps the external sidecar path when the file has no muxed audio", () => {
    const selectAudioLang = vi.fn(() => true);

    expect(
      applyPreferredMoviTracks({
        getAudioTracks: () => [],
        getAudioLangs: () => [{ lang: "eng", label: "English" }],
        selectAudioLang,
      }),
    ).toBe("applied");

    expect(selectAudioLang).toHaveBeenCalledWith("eng");
  });

  it("settles when the published audio has no English track", () => {
    expect(
      applyPreferredMoviTracks({
        getAudioTracks: () => [
          { id: 1, language: "spa", label: "Español AC-3 2.0" },
        ],
        selectAudioTrack: () => true,
        getAudioLangs: () => [],
      }),
    ).toBe("settled");
  });
});

describe("direct English catalog subtitles", () => {
  it("treats an English muxed subtitle as enough", () => {
    expect(
      muxedSubtitlesIncludeEnglish([
        { language: "spa", label: "Español SRT" },
        { language: "eng", label: "English" },
      ]),
    ).toBe(true);
    expect(
      muxedSubtitlesIncludeEnglish([{ language: "spa", label: "Español SRT" }]),
    ).toBe(false);
  });

  it("asks the catalog with the episode's tmdb id", () => {
    expect(
      directEnglishCatalogBody({
        mediaType: "tv",
        contentId: 61617,
        tmdbId: 61617,
        seasonNumber: 1,
        episodeNumber: 1,
      }),
    ).toEqual({
      mediaType: "tv",
      tmdbId: 61617,
      seasonNumber: 1,
      episodeNumber: 1,
    });
  });

  it("keeps only English catalog tracks", () => {
    const tracks = englishCatalogPlayerSubtitles([
      {
        lang: "es",
        label: "Español",
        url: "/api/scrape/play/es.vtt",
      },
      {
        lang: "en",
        label: "English",
        url: "/api/scrape/play/en.vtt",
      },
    ]);

    expect(tracks).toHaveLength(1);
    expect(tracks[0]?.lang).toBe("en");
    expect(tracks[0]?.src).toBe("/api/scrape/play/en.vtt");
  });
});
