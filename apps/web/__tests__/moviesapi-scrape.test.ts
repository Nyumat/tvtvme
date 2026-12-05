import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

import * as scrapeHttp from "@/lib/scrape/fetch";
import * as playbackProbe from "@/lib/scrape/playback-probe";

import {
  buildMoviesapiShellUrl,
  buildMoviesapiVidoraApiPath,
  buildMoviesapiVidoraApiUrl,
  extractMoviesapiPlayerKeyFromBundle,
  extractMoviesapiSpaBundlePath,
  isMoviesapiEgressHostname,
  mapMoviesapiVidoraSubtitles,
  parseMoviesapiVidoraStreams,
} from "@/lib/scrape/providers/moviesapi-shared";

const fixtureDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

const readFixture = (name: string): string =>
  readFileSync(join(fixtureDir, name), "utf8");

describe("moviesapi scrape helpers", () => {
  it("extracts the SPA bundle path from shell HTML", () => {
    const html = readFixture("moviesapi-spa-shell.html");
    expect(extractMoviesapiSpaBundlePath(html)).toBe(
      "/assets/index-DAW8kWjR.js",
    );
  });

  it("extracts x-player-key material from the SPA bundle", () => {
    const bundle = readFixture("moviesapi-spa-bundle-snippet.js");
    expect(extractMoviesapiPlayerKeyFromBundle(bundle)).toBe(
      "3a67e8866ae1d2bb9e81fe7f73315a56eb3bdf5e3e755c7554c8be6910aa6b13",
    );
  });

  it("builds Vidora API paths for movie and TV", () => {
    expect(
      buildMoviesapiVidoraApiPath({ mediaType: "movie", tmdbId: 550 }),
    ).toBe("/movie/550");
    expect(
      buildMoviesapiVidoraApiUrl(
        buildMoviesapiVidoraApiPath({
          mediaType: "movie",
          tmdbId: 550,
        })!,
      ),
    ).toBe("https://moviesapi.to/api/vidora/v1/movie/550");

    expect(
      buildMoviesapiVidoraApiPath({
        mediaType: "tv",
        tmdbId: 1396,
        seasonNumber: 1,
        episodeNumber: 1,
      }),
    ).toBe("/tv/1396/1/1");
    expect(
      buildMoviesapiShellUrl({
        mediaType: "tv",
        tmdbId: 1396,
        seasonNumber: 1,
        episodeNumber: 1,
      }),
    ).toBe("https://moviesapi.to/tv/1396/1/1");
  });

  it("parses Vidora JSON stream responses", () => {
    const payload = JSON.parse(readFixture("moviesapi-vidora-movie-550.json"));
    const streams = parseMoviesapiVidoraStreams(payload);
    expect(streams).toHaveLength(1);
    expect(streams[0]?.kind).toBe("hls");
    expect(streams[0]?.url).toContain("master.m3u8");
    expect(
      parseMoviesapiVidoraStreams({ result: false, message: "missing" }),
    ).toEqual([]);
  });

  it("orders a labeled English file ahead of Hindi and an unlabeled file", () => {
    const streams = parseMoviesapiVidoraStreams({
      result: true,
      sources: [
        {
          url: "https://cdn.example/hindi.m3u8",
          source: "Hindi",
          language: "hi",
        },
        { url: "https://cdn.example/foreign.m3u8", source: "vidora" },
        {
          url: "https://cdn.example/english.mp4",
          source: "English",
          language: "eng",
        },
      ],
    });

    expect(streams.map((stream) => stream.url)).toEqual([
      "https://cdn.example/english.mp4",
      "https://cdn.example/hindi.m3u8",
      "https://cdn.example/foreign.m3u8",
    ]);
    expect(streams.map((stream) => stream.language ?? null)).toEqual([
      "en",
      "hi",
      null,
    ]);
  });

  it("maps relative subtitle tracks to absolute MoviesAPI URLs", () => {
    const subtitles = mapMoviesapiVidoraSubtitles({
      result: true,
      sources: [
        {
          url: "https://cdn.example/master.m3u8",
          tracks: [
            {
              file: "v1/subtitles/movie/550/en.vtt",
              label: "English",
              language: "en",
            },
          ],
        },
      ],
    });
    expect(subtitles?.[0]?.url).toBe(
      "https://moviesapi.to/api/vidora/v1/subtitles/movie/550/en.vtt",
    );
  });

  it("flags MoviesAPI catalog and stream hosts for proxy egress", () => {
    expect(isMoviesapiEgressHostname("moviesapi.to")).toBe(true);
    expect(
      isMoviesapiEgressHostname("north-man.kurututujohn.workers.dev"),
    ).toBe(true);
    expect(isMoviesapiEgressHostname("example.com")).toBe(false);
  });
});

describe("moviesapi playback language", () => {
  it("probes English before a taller Hindi source", async () => {
    const english = "https://cdn.example/english.mp4";
    const hindi = "https://cdn.example/hindi.m3u8";
    const shell = `${readFixture("moviesapi-spa-shell.html")}${" ".repeat(600)}`;
    const fetchText = vi
      .spyOn(scrapeHttp, "scrapeFetchText")
      .mockImplementation(async (url) => ({
        status: 200,
        text: String(url).endsWith(".js")
          ? readFixture("moviesapi-spa-bundle-snippet.js")
          : shell,
      }));
    const fetchMock = vi.spyOn(scrapeHttp, "scrapeFetch").mockResolvedValue(
      Response.json({
        result: true,
        sources: [
          { url: hindi, source: "Hindi", language: "hindi" },
          { url: english, source: "English", language: "english" },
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
      const { scrapeMoviesapi } = await import(
        "@/lib/scrape/providers/moviesapi"
      );
      const result = await scrapeMoviesapi({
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
        expect(result.qualities ?? []).toEqual([]);
      }
    } finally {
      fetchText.mockRestore();
      fetchMock.mockRestore();
      probe.mockRestore();
    }
  });
});

describe.skipIf(!process.env.MOVIESAPI_LIVE)("moviesapi live scrape", () => {
  it("returns ok:true for movie 550 and TV 1399/1/1", async () => {
    const { scrapeMoviesapi } = await import(
      "@/lib/scrape/providers/moviesapi"
    );

    const movie = await scrapeMoviesapi({ mediaType: "movie", tmdbId: 550 });
    if (!movie.ok) {
      throw new Error(`movie 550 failed: ${movie.error}`);
    }
    expect(movie.ok).toBe(true);
    if (movie.ok) {
      expect(movie.streamUrl).toMatch(/\.m3u8|\.mp4/i);
    }

    const tv = await scrapeMoviesapi({
      mediaType: "tv",
      tmdbId: 1399,
      seasonNumber: 1,
      episodeNumber: 1,
    });
    if (!tv.ok) {
      throw new Error(`tv 1399/1/1 failed: ${tv.error}`);
    }
    expect(tv.ok).toBe(true);
    if (tv.ok) {
      expect(tv.streamUrl).toMatch(/\.m3u8|\.mp4/i);
    }

    const missing = await scrapeMoviesapi({
      mediaType: "tv",
      tmdbId: 1396,
      seasonNumber: 1,
      episodeNumber: 1,
    });
    expect(missing.ok).toBe(false);
  }, 180_000);
});
