import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, beforeEach, vi } from "vitest";

import {
  resetSubtitleCueEndCacheForTests,
  useClosestEnglishSubtitle,
} from "@/hooks/use-closest-english-subtitle";
import { shouldLoadCatalogSubtitles } from "@/hooks/use-playback-resolve";
import {
  lastCueEndSeconds,
  pickClosestEnglishTrackId,
  preferredSubtitleIndex,
  publishClosestEnglishTrackId,
  readClosestEnglishTrackId,
  resetClosestEnglishSubtitleForTests,
} from "@/lib/playback/subtitle-timeline";
import {
  resetTrackPreferencesForTests,
  updateTrackPreferences,
} from "@/lib/playback/track-preferences-storage";

const cue = (end: string) => `WEBVTT\n\n00:00:01.000 --> ${end}\nHi\n`;

describe("lastCueEndSeconds", () => {
  it("reads the last cue from hour, minute, and SRT timestamps", () => {
    expect(
      lastCueEndSeconds(`WEBVTT

00:00:55.680 --> 00:00:58.140
[CHILDREN LAUGHING]

2:09.796 --> 2:12.140
Are you here to kill me?

02:27:55.532 --> 02:27:57.533
[ENGLISH - US - SDH]
`),
    ).toBeCloseTo(8877.533, 3);

    expect(
      lastCueEndSeconds(`1
00:02:09,796 --> 00:02:12,000
Hi

2
02:19:22,000 --> 02:19:24,500
End
`),
    ).toBeCloseTo(8364.5, 3);
  });

  it("uses the last cue end when a later cue finishes earlier", () => {
    expect(
      lastCueEndSeconds(`00:01:00.000 --> 00:01:40.000
a

00:01:30.000 --> 00:01:35.000
b
`),
    ).toBeCloseTo(95, 3);
  });
});

describe("pickClosestEnglishTrackId", () => {
  it("keeps the English file whose last cue ends closest to the video", () => {
    expect(
      pickClosestEnglishTrackId(
        [
          { id: "cam", lang: "English", cueEndSeconds: 8362 },
          { id: "bluray", lang: "en", cueEndSeconds: 8877.533 },
          { id: "bengali", lang: "Bengali", cueEndSeconds: 8888 },
        ],
        8888,
      ),
    ).toBe("bluray");

    expect(
      pickClosestEnglishTrackId(
        [
          { id: "theatrical", lang: "English", cueEndSeconds: 9720 },
          { id: "extended", lang: "English", cueEndSeconds: 10466.66 },
        ],
        10689,
      ),
    ).toBe("extended");
  });

  it("keeps a single English track, including when the gap is large", () => {
    expect(
      pickClosestEnglishTrackId(
        [{ id: "only", lang: "English", cueEndSeconds: 1000 }],
        10000,
      ),
    ).toBe("only");
  });

  it("ignores a closer combined-language file", () => {
    expect(
      pickClosestEnglishTrackId(
        [
          {
            id: "bilingual",
            lang: "en",
            label: "Chinese + English",
            cueEndSeconds: 4472,
          },
          { id: "english", lang: "English", cueEndSeconds: 4400 },
        ],
        4472,
      ),
    ).toBe("english");
  });

  it("breaks ties by English score, then earlier index", () => {
    expect(
      pickClosestEnglishTrackId(
        [
          {
            id: "bilingual",
            lang: "en",
            label: "Chinese / English",
            cueEndSeconds: 100,
          },
          { id: "english", lang: "en", label: "English", cueEndSeconds: 100 },
        ],
        100,
      ),
    ).toBe("english");

    expect(
      pickClosestEnglishTrackId(
        [
          { id: "first", lang: "en", cueEndSeconds: 100 },
          { id: "second", lang: "eng", cueEndSeconds: 100 },
        ],
        100,
      ),
    ).toBe("first");
  });

  it("returns null when no English cue end is known", () => {
    expect(
      pickClosestEnglishTrackId(
        [{ id: "bengali", lang: "Bengali", cueEndSeconds: 8888 }],
        8888,
      ),
    ).toBeNull();
    expect(
      pickClosestEnglishTrackId([{ id: "english", lang: "English" }], 8888),
    ).toBeNull();
  });
});

describe("preferredSubtitleIndex", () => {
  beforeEach(() => {
    resetClosestEnglishSubtitleForTests();
  });

  it("uses the closest English id and leaves other languages alone", () => {
    const tracks = [
      { id: "short", lang: "English" },
      { id: "extended", lang: "en" },
      { id: "spanish", lang: "Spanish" },
    ];

    expect(preferredSubtitleIndex(tracks, "english", "extended")).toBe(1);
    expect(preferredSubtitleIndex(tracks, "spanish", "extended")).toBe(2);
    expect(preferredSubtitleIndex(tracks, "english", "missing")).toBe(0);
  });

  it("stores the choice per title and source", () => {
    publishClosestEnglishTrackId("movie:1", "source-a", "extended");
    expect(readClosestEnglishTrackId("movie:1", "source-a")).toBe("extended");
    expect(readClosestEnglishTrackId("movie:1", "source-b")).toBeNull();
    expect(readClosestEnglishTrackId("movie:2", "source-a")).toBeNull();
  });
});

describe("useClosestEnglishSubtitle", () => {
  beforeEach(() => {
    resetClosestEnglishSubtitleForTests();
    resetSubtitleCueEndCacheForTests();
    resetTrackPreferencesForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("fetches only when two English files exist and keeps the closer ending", async () => {
    const fetchMock = vi.fn(async (src: string) => {
      const body = String(src).includes("short")
        ? cue("02:19:22.000")
        : cue("02:27:57.533");
      return new Response(body, { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderHook(() =>
      useClosestEnglishSubtitle({
        tracks: [
          {
            id: "short",
            src: "/captions/short.vtt",
            lang: "English",
            label: "English",
          },
          {
            id: "long",
            src: "/captions/long.vtt",
            lang: "en",
            label: "English",
          },
          {
            id: "bengali",
            src: "/captions/bn.vtt",
            lang: "Bengali",
            label: "Bengali",
          },
        ],
        duration: 8888,
        scopeKey: "movie:1",
        sourceKey: "play",
        preferEnglishSubtitles: true,
      }),
    );

    await waitFor(() => {
      expect(readClosestEnglishTrackId("movie:1", "play")).toBe("long");
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not fetch a single English file, a short video, or a saved non-English language", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const tracks = [
      {
        id: "short",
        src: "/captions/short.vtt",
        lang: "English",
        label: "English",
      },
      {
        id: "long",
        src: "/captions/long.vtt",
        lang: "en",
        label: "English",
      },
    ];

    renderHook(() =>
      useClosestEnglishSubtitle({
        tracks: tracks.slice(0, 1),
        duration: 8888,
        scopeKey: "movie:1",
        sourceKey: "play",
        preferEnglishSubtitles: true,
      }),
    );
    renderHook(() =>
      useClosestEnglishSubtitle({
        tracks,
        duration: 30,
        scopeKey: "movie:2",
        sourceKey: "play",
        preferEnglishSubtitles: true,
      }),
    );
    updateTrackPreferences("movie:3", {
      subtitleLang: "spanish",
      audioLang: null,
    });
    renderHook(() =>
      useClosestEnglishSubtitle({
        tracks,
        duration: 8888,
        scopeKey: "movie:3",
        sourceKey: "play",
        preferEnglishSubtitles: true,
      }),
    );

    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("skips the catalog files when the playing file already has English", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    publishClosestEnglishTrackId("movie:1", "play", "stale");

    renderHook(() =>
      useClosestEnglishSubtitle({
        tracks: [
          {
            id: "short",
            src: "/captions/short.vtt",
            lang: "English",
            label: "English",
          },
          {
            id: "long",
            src: "/captions/long.vtt",
            lang: "en",
            label: "English",
          },
        ],
        duration: 8888,
        scopeKey: "movie:1",
        sourceKey: "play",
        preferEnglishSubtitles: true,
        hasMuxedEnglishTrack: () => true,
      }),
    );

    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(readClosestEnglishTrackId("movie:1", "play")).toBeNull();
  });
});

describe("shouldLoadCatalogSubtitles", () => {
  it("loads catalog sidecars when no native captions are known", () => {
    expect(
      shouldLoadCatalogSubtitles({
        providerId: "direct",
        subtitlesDeferred: true,
      }),
    ).toBe(true);
    expect(
      shouldLoadCatalogSubtitles({
        providerId: "direct",
        subtitlesDeferred: true,
        payload: { nativeSubtitleTrackCount: 2 },
      }),
    ).toBe(false);
    expect(
      shouldLoadCatalogSubtitles({
        providerId: "vidrock",
        subtitlesDeferred: true,
      }),
    ).toBe(true);
    expect(
      shouldLoadCatalogSubtitles({
        providerId: "vidrock",
        subtitlesDeferred: false,
      }),
    ).toBe(false);
  });
});
