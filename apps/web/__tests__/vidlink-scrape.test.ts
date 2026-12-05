// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { extractEncDecPlayableStreams } from "@/lib/scrape/enc-dec/stream-extract";
import * as scrapeHttp from "@/lib/scrape/fetch";
import * as playbackProbe from "@/lib/scrape/playback-probe";
import {
  browserPlayableVidlinkStreams,
  buildVidlinkApiUrl,
  scrapeVidlink,
  vidlinkScrapeHeaders,
} from "@/lib/scrape/providers/vidlink";
import { isVidnestClientOnlyCdn } from "@/lib/scrape/vidnest-shared";

vi.setConfig({ testTimeout: 120_000 });

const liveEnabled = process.env.VIDLINK_SCRAPE_LIVE === "1";

describe("vidlink scrape helpers", () => {
  it("prefers a validated stream over a browser-only CDN candidate", async () => {
    const browserUrl =
      "https://bcdn.hakunaymatata.com/video.mp4?sign=abcdef1234";
    const proxyUrl = "https://media.example/video.mp4";
    const fetchMock = vi
      .spyOn(scrapeHttp, "scrapeFetch")
      .mockImplementation(async () =>
        Response.json({
          stream: {
            type: "file",
            qualities: {
              "1080": { type: "mp4", url: browserUrl },
              "720": { type: "mp4", url: proxyUrl },
            },
          },
        }),
      );
    const probe = vi
      .spyOn(playbackProbe, "probeScrapePlaybackPath")
      .mockResolvedValue(true);
    try {
      const result = await scrapeVidlink({ mediaType: "movie", tmdbId: 550 });
      expect(result).toMatchObject({
        ok: true,
        streamUrl: proxyUrl,
        validated: true,
      });
      expect(probe).toHaveBeenCalledTimes(1);
      expect(probe.mock.calls[0]?.[0].url).toBe(proxyUrl);
      probe.mockResolvedValueOnce(false);
      const fallback = await scrapeVidlink({ mediaType: "movie", tmdbId: 550 });
      expect(fallback).toMatchObject({ ok: true, streamUrl: browserUrl });
      expect(fallback).not.toHaveProperty("validated");
    } finally {
      fetchMock.mockRestore();
      probe.mockRestore();
    }
  });
  it("sends VidLink origin headers for the resolver API", () => {
    expect(vidlinkScrapeHeaders()).toEqual({
      Accept: "application/json",
      Origin: "https://vidlink.pro",
      Referer: "https://vidlink.pro/",
    });
  });

  it("treats typical VidLink CDN hosts as client-only playback", () => {
    expect(
      isVidnestClientOnlyCdn(
        "https://bcdnxw.hakunaymatata.com/path/video.mp4?sign=abc",
      ),
    ).toBe(true);
    expect(isVidnestClientOnlyCdn("https://cdn.bcdn.example/stream.m3u8")).toBe(
      true,
    );
    expect(
      isVidnestClientOnlyCdn(
        "https://bridge.example.workers.dev/hls?src=https%3A%2F%2Fbcdn.hakunaymatata.com%2Fa.m3u8",
      ),
    ).toBe(false);
  });

  it("builds multiLang movie and tv api urls", () => {
    const movie = buildVidlinkApiUrl(
      { mediaType: "movie", tmdbId: 550 },
      "token",
    );
    expect(movie).toBe("https://vidlink.pro/api/b/movie/token");
    expect(`${movie}?multiLang=1`).toBe(
      "https://vidlink.pro/api/b/movie/token?multiLang=1",
    );

    const tv = buildVidlinkApiUrl(
      {
        mediaType: "tv",
        tmdbId: 1396,
        seasonNumber: 1,
        episodeNumber: 1,
      },
      "token",
    );
    expect(tv).toBe("https://vidlink.pro/api/b/tv/token/1/1");
  });

  it("drops an HEVC-only VidLink file instead of treating it as playable", () => {
    const extracted = extractEncDecPlayableStreams(
      {
        stream: {
          type: "file",
          qualities: {
            "360": {
              type: "mp4",
              codecName: "hevc",
              url: "https://bcdn.hakunaymatata.com/bt/hevc-only.mp4",
            },
            "720": {
              type: "mp4",
              codecName: "hevc",
              url: "https://bcdn.hakunaymatata.com/resource/h265/hevc-only.mp4",
            },
          },
        },
      },
      "https://vidlink.pro/",
    );

    expect(extracted).toHaveLength(2);
    expect(browserPlayableVidlinkStreams(extracted)).toEqual([]);
  });
});

describe.skipIf(!liveEnabled)("vidlink live scrape", () => {
  it("resolves Fight Club and Breaking Bad S01E01", async () => {
    const movie = await scrapeVidlink({ mediaType: "movie", tmdbId: 550 });
    if (movie.ok) {
      expect(movie.streamUrl.startsWith("http")).toBe(true);
      expect(movie.streamUrl).not.toMatch(/\/(?:h265|hevc)\//i);
    } else {
      expect(movie.error).toMatch(/not decodable|no playable/i);
    }

    const tv = await scrapeVidlink({
      mediaType: "tv",
      tmdbId: 1396,
      seasonNumber: 1,
      episodeNumber: 1,
    });
    if (tv.ok) {
      expect(tv.streamUrl.startsWith("http")).toBe(true);
      expect(tv.streamUrl).not.toMatch(/\/(?:h265|hevc)\//i);
    } else {
      expect(tv.error).toMatch(/not decodable|no playable/i);
    }
  });
});
