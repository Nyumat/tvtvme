import { describe, expect, it, vi } from "vitest";

import * as scrapeHttp from "@/lib/scrape/fetch";
import * as playbackProbe from "@/lib/scrape/playback-probe";
import {
  buildCineruvStreamUrl,
  buildCineruvSubtitleUrl,
  cineruvSourceKind,
  collectCineruvSources,
  mapCineruvSubtitles,
  scrapeCineruv,
} from "@/lib/scrape/providers/cineruv";

describe("buildCineruvStreamUrl", () => {
  it("keeps movie queries free of season and episode", () => {
    expect(
      buildCineruvStreamUrl("https://api.cineruv.website", {
        mediaType: "movie",
        tmdbId: 119738,
      }),
    ).toBe("https://api.cineruv.website/api/stream?tmdbId=119738&type=movie");
  });

  it("adds TV season and episode, defaulting missing numbers to 1", () => {
    expect(
      buildCineruvStreamUrl("https://api.movenerds.space", {
        mediaType: "tv",
        tmdbId: 1399,
      }),
    ).toBe(
      "https://api.movenerds.space/api/stream?tmdbId=1399&type=tv&season=1&episode=1",
    );
    expect(
      buildCineruvSubtitleUrl("https://api.cineruv.website", {
        mediaType: "tv",
        tmdbId: 1399,
        seasonNumber: 2,
        episodeNumber: 4,
      }),
    ).toBe(
      "https://api.cineruv.website/api/subtitles?tmdbId=1399&type=tv&season=2&episode=4",
    );
  });
});

describe("collectCineruvSources", () => {
  const playlist = "https://api.example.test/api/proxy/master.m3u8?id=1";
  const mp4 = "https://cdn.example.test/thunder.mp4";

  it("keeps primary HLS and MP4 urls, then unseen provider urls", () => {
    const sources = collectCineruvSources({
      success: true,
      primarySources: [
        { id: "a", name: "Orion", url: playlist, type: "hls", quality: "auto" },
        { id: "empty", url: "", type: "hls" },
        {
          id: "embed",
          url: "https://embed.example.test/movie/1",
          type: "embed",
        },
      ],
      allProviders: {
        vidzee: [{ id: "b", name: "File", url: mp4, type: "mp4" }],
        kkphim: [],
        vidsrc: [{ id: "a2", url: playlist, type: "hls" }],
      },
    });

    expect(sources.map((source) => source.url)).toEqual([playlist, mp4]);
    expect(cineruvSourceKind(sources[0]!)).toBe("hls");
    expect(cineruvSourceKind(sources[1]!)).toBe("mp4");
  });

  it("returns nothing when the API reports failure", () => {
    expect(
      collectCineruvSources({
        success: false,
        primarySources: [{ url: playlist, type: "hls" }],
      }),
    ).toEqual([]);
  });
});

describe("mapCineruvSubtitles", () => {
  it("maps English VTT rows and drops empty urls", () => {
    expect(
      mapCineruvSubtitles(
        [
          {
            label: "English",
            language: "eng",
            url: "https://api.example.test/api/subtitles/vtt?id=en",
          },
          { label: "Missing", language: "es", url: "" },
        ],
        "https://cineruv.website/",
      ),
    ).toEqual([
      {
        label: "English",
        language: "en",
        lang: "en",
        url: "https://api.example.test/api/subtitles/vtt?id=en",
        referer: "https://cineruv.website/",
        format: "vtt",
      },
    ]);
  });
});

describe("scrapeCineruv startup", () => {
  const streamUrl = "https://cdn.example.test/movie/master.m3u8";

  const mockPlayableHost = (body: Record<string, unknown>) => {
    const fetchMock = vi
      .spyOn(scrapeHttp, "scrapeFetch")
      .mockImplementation((url) => {
        if (String(url).includes("/api/subtitles")) {
          return new Promise<Response>(() => {
            /* A host subtitle fetch that never settles. */
          });
        }
        return Promise.resolve(Response.json(body));
      });
    const probe = vi
      .spyOn(playbackProbe, "probeScrapePlaybackPath")
      .mockResolvedValue(true);
    return { fetchMock, probe };
  };

  it("returns the probed stream while a subtitle fetch would hang", async () => {
    const { fetchMock, probe } = mockPlayableHost({
      success: true,
      primarySources: [
        {
          id: "a",
          name: "Orion",
          url: streamUrl,
          type: "hls",
          quality: "auto",
        },
      ],
    });

    try {
      const result = await Promise.race([
        scrapeCineruv({ mediaType: "movie", tmdbId: 119738 }),
        new Promise<never>((_, reject) => {
          setTimeout(
            () => reject(new Error("subtitle fetch delayed the stream")),
            400,
          );
        }),
      ]);

      expect(result).toMatchObject({
        ok: true,
        providerId: "cineruv",
        streamUrl,
        referer: "https://cineruv.website/",
        validated: true,
      });
      expect(result).not.toHaveProperty("subtitles");
      expect(result).not.toHaveProperty("audioVersions");
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).includes("/api/subtitles"),
        ),
      ).toBe(false);
    } finally {
      fetchMock.mockRestore();
      probe.mockRestore();
    }
  });

  it("attaches inline subtitle rows without a second request", async () => {
    const subtitleUrl = "https://api.example.test/api/subtitles/vtt?id=en";
    const { fetchMock, probe } = mockPlayableHost({
      success: true,
      primarySources: [{ id: "a", name: "Orion", url: streamUrl, type: "hls" }],
      subtitles: [{ label: "English", language: "eng", url: subtitleUrl }],
    });

    try {
      await expect(
        scrapeCineruv({ mediaType: "movie", tmdbId: 119738 }),
      ).resolves.toMatchObject({
        ok: true,
        streamUrl,
        subtitles: [
          {
            label: "English",
            language: "en",
            lang: "en",
            url: subtitleUrl,
            referer: "https://cineruv.website/",
            format: "vtt",
          },
        ],
      });
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).includes("/api/subtitles"),
        ),
      ).toBe(false);
    } finally {
      fetchMock.mockRestore();
      probe.mockRestore();
    }
  });

  it("starts on English when Hindi is listed first", async () => {
    const english = "https://cdn.example.test/english.m3u8";
    const hindi = "https://cdn.example.test/hindi.m3u8";
    const foreign = "https://cdn.example.test/foreign.m3u8";
    const fetchMock = vi.spyOn(scrapeHttp, "scrapeFetch").mockResolvedValue(
      Response.json({
        success: true,
        primarySources: [
          {
            id: "hi",
            name: "Hindi",
            url: hindi,
            type: "hls",
            language: "hindi",
            quality: "2160p",
          },
          {
            id: "x",
            name: "Server",
            url: foreign,
            type: "hls",
            quality: "1080p",
          },
          {
            id: "en",
            name: "English",
            url: english,
            type: "hls",
            language: "en",
            quality: "720p",
          },
        ],
      }),
    );
    const probed: string[] = [];
    const probe = vi
      .spyOn(playbackProbe, "probeScrapePlaybackPath")
      .mockImplementation(async (target) => {
        probed.push(target.url);
        return true;
      });

    try {
      const result = await scrapeCineruv({
        mediaType: "movie",
        tmdbId: 734253,
      });
      expect(result).toMatchObject({
        ok: true,
        streamUrl: english,
        defaultAudioLang: "en",
        audioVersions: [
          { lang: "en", label: "English", url: english },
          { lang: "hi", label: "Hindi", url: hindi },
        ],
      });
      expect(probed).toEqual([english]);
      if (result.ok) {
        expect(result.qualities?.map((quality) => quality.url)).toEqual([
          english,
        ]);
      }
    } finally {
      fetchMock.mockRestore();
      probe.mockRestore();
    }
  });

  it("keeps the proved rendition height", async () => {
    const fetchMock = vi.spyOn(scrapeHttp, "scrapeFetch").mockResolvedValue(
      Response.json({
        success: true,
        primarySources: [
          { id: "a", name: "Orion", url: streamUrl, type: "hls" },
        ],
      }),
    );
    const probe = vi
      .spyOn(playbackProbe, "probeScrapePlaybackPath")
      .mockImplementation(async (_target, _kind, options) => {
        if (options?.measured) {
          options.measured.maxVideoHeight = 1080;
          options.measured.audioLanguages = ["ja"];
        }
        return true;
      });

    try {
      await expect(
        scrapeCineruv({ mediaType: "movie", tmdbId: 372058 }),
      ).resolves.toMatchObject({
        ok: true,
        streamUrl,
        validated: true,
        maxVideoHeight: 1080,
        audioLanguages: ["ja"],
      });
    } finally {
      fetchMock.mockRestore();
      probe.mockRestore();
    }
  });
});
