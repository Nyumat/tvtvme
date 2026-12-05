import { describe, expect, it } from "vitest";

import {
  buildFramextvStreamUrl,
  mapFramextvSources,
  mapFramextvSubtitles,
} from "@/lib/scrape/providers/framextv";
import {
  buildVidlyEmbedUrl,
  parseVidlyEmbed,
} from "@/lib/scrape/providers/vidly";

describe("frameXTV", () => {
  it("builds movie and TV stream URLs", () => {
    expect(
      buildFramextvStreamUrl("https://api.framextv.xyz", {
        mediaType: "movie",
        tmdbId: 550,
      }),
    ).toBe("https://api.framextv.xyz/api/stream?id=550&type=movie");
    expect(
      buildFramextvStreamUrl("https://api.framextv.xyz", {
        mediaType: "tv",
        tmdbId: 1396,
        seasonNumber: 1,
        episodeNumber: 1,
      }),
    ).toBe(
      "https://api.framextv.xyz/api/stream?id=1396&type=tv&season=1&episode=1",
    );
    expect(
      buildFramextvStreamUrl("https://api.framextv.xyz", {
        mediaType: "tv",
        tmdbId: 1396,
      }),
    ).toBeNull();
  });

  it("keeps HLS sources and subtitle rows", () => {
    expect(
      mapFramextvSources([
        {
          url: "https://cdn.example/a/index.m3u8",
          type: "hls",
          quality: "1080p",
        },
        { url: "not a url", type: "hls" },
        { url: "https://cdn.example/skip", type: "iframe" },
      ]),
    ).toEqual([
      {
        label: "1080p",
        url: "https://cdn.example/a/index.m3u8",
        referer: "https://framextv.cc/",
      },
    ]);
    expect(
      mapFramextvSubtitles([
        {
          url: "https://cdn.example/en.vtt",
          label: "English",
          language: "en",
          format: "vtt",
        },
      ])[0],
    ).toMatchObject({ lang: "en", format: "vtt" });
  });
});

describe("Vidly", () => {
  it("builds page URLs and reads the preload playlist", () => {
    expect(buildVidlyEmbedUrl({ mediaType: "movie", tmdbId: 550 })).toBe(
      "https://vidly.pro/movie/550",
    );
    expect(
      buildVidlyEmbedUrl({
        mediaType: "tv",
        tmdbId: 1396,
        seasonNumber: 1,
        episodeNumber: 1,
      }),
    ).toBe("https://vidly.pro/tv/1396/1/1");
    const html = `<link rel="preload" href="https://img.example/media/abc/index.m3u8" as="fetch" crossorigin=""/>`;
    expect(parseVidlyEmbed(html)).toEqual([
      {
        label: "Auto",
        url: "https://img.example/media/abc/index.m3u8",
        referer: "https://vidly.pro/",
      },
    ]);
  });
});

describe.runIf(process.env.FMHY_LIVE === "1")(
  "fmhy provider live scrape",
  () => {
    const cases = [
      {
        label: "movie",
        input: { mediaType: "movie" as const, tmdbId: 550 },
      },
      {
        label: "tv",
        input: {
          mediaType: "tv" as const,
          tmdbId: 1396,
          seasonNumber: 1,
          episodeNumber: 1,
        },
      },
    ];

    for (const providerId of ["framextv", "vidly"] as const) {
      for (const testCase of cases) {
        it(`${providerId} resolves ${testCase.label}`, async () => {
          const { scrapeProvider } = await import("@/lib/scrape");
          const result = await scrapeProvider(providerId, testCase.input);
          if (!result.ok) {
            throw new Error(result.error);
          }
          expect(result.streamUrl).toMatch(/^https:\/\//);
          expect(result.streamUrl.toLowerCase()).toContain("m3u8");
          expect(result.providerId).toBe(providerId);
        }, 40_000);
      }
    }

    it("framextv resolves an anime movie and a series episode", async () => {
      const { scrapeProvider } = await import("@/lib/scrape");
      const cases = [
        { mediaType: "movie" as const, tmdbId: 372058 },
        {
          mediaType: "tv" as const,
          tmdbId: 37854,
          seasonNumber: 1,
          episodeNumber: 1,
        },
      ];
      for (const input of cases) {
        const result = await scrapeProvider("framextv", input);
        if (!result.ok) {
          throw new Error(`${input.tmdbId}: ${result.error}`);
        }
        expect(result.streamUrl.toLowerCase()).toContain("m3u8");
      }
    }, 40_000);

    it("animetvplus resolves an episode and an anime movie", async () => {
      const { scrapeAnimeProvider } = await import("@/lib/scrape/anime");
      for (const anilistId of [21, 21519]) {
        const result = await scrapeAnimeProvider("animetvplus", {
          anilistId,
          episodeNumber: 1,
          translationType: "sub",
        });
        if (!result.ok) {
          throw new Error(`${anilistId}: ${result.error}`);
        }
        expect(result.streamUrl).toContain("edge.animetvplus.xyz");
        expect(result.streamKind).toBe("hls");
      }
    }, 40_000);
  },
);
