import { afterEach, describe, expect, it, vi } from "vitest";

import { isPlayableHlsStream } from "@/lib/scrape/anime/hls-sanity";
import { scrapeJustanime } from "@/lib/scrape/anime/providers/justanime";
import { scrapeKickassanime } from "@/lib/scrape/anime/providers/kickassanime";
import { scrapeFetch, scrapeFetchText } from "@/lib/scrape/fetch";
import { probeScrapePlaybackPath } from "@/lib/scrape/playback-probe";
import { scrapeVidSrc } from "@/lib/scrape/providers/vidsrc";

vi.mock("@/lib/scrape/fetch", () => ({
  scrapeFetch: vi.fn(),
  scrapeFetchText: vi.fn(),
  cancelResponseBody: vi.fn(async () => undefined),
}));

vi.mock("@/lib/scrape/playback-probe", () => ({
  probeScrapePlaybackPath: vi.fn(),
}));

vi.mock("@/lib/scrape/anime/hls-sanity", () => ({
  isPlayableHlsStream: vi.fn(),
}));

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const mockVidsrcTextFetches = (streamUrls: readonly string[]) => {
  vi.mocked(scrapeFetchText).mockImplementation(async (url) => {
    const href = String(url);
    if (href.includes("vs_src.php")) {
      return {
        status: 200,
        text: JSON.stringify({
          src: "https://stellarconductornexus.com/embed/movie/550?vs=abc",
        }),
      };
    }
    if (href.includes("/embed/player/")) {
      return {
        status: 200,
        text: '<script>window.CONFIG = {"apiToken":"eyJleHAiOjE3OTM2OTc2OTQ.signature"};</script>',
      };
    }
    if (href.includes("api.php")) {
      return {
        status: 200,
        text: JSON.stringify({ data: { stream_urls: streamUrls } }),
      };
    }
    if (href.includes("generate.php")) {
      return { status: 200, text: "jwt-token" };
    }
    throw new Error(`unexpected text fetch ${href}`);
  });
};

describe("candidate url races", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("VidSrc overlaps the first two urls and keeps the earlier one on a hit", async () => {
    vi.useFakeTimers();
    const streamUrls = [
      "https://slow.example/master.m3u8",
      "https://fast.example/master.m3u8",
      "https://later.example/master.m3u8",
    ];
    mockVidsrcTextFetches(streamUrls);

    const started: string[] = [];
    vi.mocked(probeScrapePlaybackPath).mockImplementation(async (payload) => {
      started.push(payload.url);
      if (payload.url.includes("slow.example")) {
        await new Promise((resolve) => setTimeout(resolve, 40));
        return true;
      }
      if (payload.url.includes("fast.example")) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return true;
      }
      return true;
    });

    let settled = false;
    const pending = scrapeVidSrc({ mediaType: "movie", tmdbId: 550 }).then(
      (value) => {
        settled = true;
        return value;
      },
    );
    await vi.advanceTimersByTimeAsync(39);
    expect(settled).toBe(false);
    expect(started.some((url) => url.includes("slow.example"))).toBe(true);
    expect(started.some((url) => url.includes("fast.example"))).toBe(true);
    expect(started.some((url) => url.includes("later.example"))).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const winner = await pending;
    expect(winner.ok).toBe(true);
    if (winner.ok) {
      expect(winner.streamUrl).toContain("slow.example");
      expect(winner.validated).toBe(true);
    }
  });

  it("VidSrc returns the second url when the first probe fails", async () => {
    vi.useFakeTimers();
    const streamUrls = [
      "https://junk.example/master.m3u8",
      "https://good.example/master.m3u8",
      "https://later.example/master.m3u8",
    ];
    mockVidsrcTextFetches(streamUrls);
    const started: string[] = [];
    vi.mocked(probeScrapePlaybackPath).mockImplementation(async (payload) => {
      started.push(payload.url);
      if (payload.url.includes("junk.example")) {
        await new Promise((resolve) => setTimeout(resolve, 80));
        return false;
      }
      if (payload.url.includes("good.example")) {
        await new Promise((resolve) => setTimeout(resolve, 30));
        return true;
      }
      return true;
    });

    let settled = false;
    const pending = scrapeVidSrc({ mediaType: "movie", tmdbId: 550 }).then(
      (value) => {
        settled = true;
        return value;
      },
    );
    await vi.advanceTimersByTimeAsync(79);
    expect(settled).toBe(false);
    expect(started.some((url) => url.includes("later.example"))).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const winner = await pending;
    expect(winner.ok).toBe(true);
    if (winner.ok) {
      expect(winner.streamUrl).toContain("good.example");
    }
    expect(started.some((url) => url.includes("later.example"))).toBe(false);
  });

  it("JustAnime overlaps the top two anineko urls and keeps 1080p on a hit", async () => {
    vi.useFakeTimers();
    vi.mocked(scrapeFetch).mockImplementation(async (url) => {
      const href = String(url);
      if (href.includes("/megaplay")) {
        return jsonResponse({ error: "no" }, 404);
      }
      if (href.includes("/anineko/sub/hd2")) {
        return jsonResponse({
          sources: [
            {
              url: "https://cdn.example/720.m3u8",
              quality: "720p",
              isM3U8: true,
            },
            {
              url: "https://cdn.example/1080.m3u8",
              quality: "1080p",
              isM3U8: true,
            },
            {
              url: "https://cdn.example/360.m3u8",
              quality: "360p",
              isM3U8: true,
            },
          ],
        });
      }
      throw new Error(`unexpected fetch ${href}`);
    });

    const started: string[] = [];
    vi.mocked(isPlayableHlsStream).mockImplementation(async (url) => {
      started.push(url);
      if (url.includes("1080")) {
        await new Promise((resolve) => setTimeout(resolve, 40));
        return true;
      }
      if (url.includes("720")) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return true;
      }
      return true;
    });

    let settled = false;
    const pending = scrapeJustanime({
      anilistId: 1,
      episodeNumber: 3,
      translationType: "sub",
    }).then((value) => {
      settled = true;
      return value;
    });
    await vi.advanceTimersByTimeAsync(39);
    expect(settled).toBe(false);
    expect(started).toEqual([
      "https://cdn.example/1080.m3u8",
      "https://cdn.example/720.m3u8",
    ]);
    await vi.advanceTimersByTimeAsync(1);
    const winner = await pending;
    expect(winner.ok).toBe(true);
    if (winner.ok) {
      expect(winner.streamUrl).toBe("https://cdn.example/1080.m3u8");
    }
  });

  it("KickAss overlaps the first two servers when the first probe fails", async () => {
    vi.useFakeTimers();
    vi.mocked(scrapeFetch).mockImplementation(async (url) => {
      const href = String(url);
      if (href.includes("graphql.anilist.co")) {
        return jsonResponse({}, 503);
      }
      if (href.includes("/api/fsearch")) {
        return jsonResponse({
          result: [{ slug: "frieren", title: "Frieren" }],
        });
      }
      if (href.includes("/episodes?")) {
        return jsonResponse({
          pages: 1,
          result: [{ slug: "abc", episode_number: 1 }],
        });
      }
      if (href.includes("/episode/ep-1-abc")) {
        return jsonResponse({
          result: {
            servers: [
              {
                name: "other",
                src: "https://player.example/b?source=other",
              },
              {
                name: "vid",
                src: "https://player.example/a?source=vidstream",
              },
              {
                name: "late",
                src: "https://player.example/c?source=late",
              },
            ],
          },
        });
      }
      throw new Error(`unexpected fetch ${href}`);
    });
    vi.mocked(scrapeFetchText).mockImplementation(async (url) => {
      const href = String(url);
      const manifest = href.includes("source=vidstream")
        ? "https://cdn.example/junk.m3u8"
        : href.includes("source=other")
          ? "https://cdn.example/good.m3u8"
          : "https://cdn.example/later.m3u8";
      return { status: 200, text: manifest };
    });

    const started: string[] = [];
    vi.mocked(probeScrapePlaybackPath).mockImplementation(async (payload) => {
      started.push(payload.url);
      if (payload.url.includes("junk")) {
        await new Promise((resolve) => setTimeout(resolve, 80));
        return false;
      }
      if (payload.url.includes("good")) {
        await new Promise((resolve) => setTimeout(resolve, 30));
        return true;
      }
      return true;
    });

    let settled = false;
    const pending = scrapeKickassanime({
      anilistId: 1,
      episodeNumber: 1,
      query: "Frieren",
      translationType: "sub",
    }).then((value) => {
      settled = true;
      return value;
    });
    await vi.advanceTimersByTimeAsync(79);
    expect(settled).toBe(false);
    expect(started).toEqual([
      "https://cdn.example/junk.m3u8",
      "https://cdn.example/good.m3u8",
    ]);
    await vi.advanceTimersByTimeAsync(1);
    const winner = await pending;
    expect(winner.ok).toBe(true);
    if (winner.ok) {
      expect(winner.streamUrl).toBe("https://cdn.example/good.m3u8");
    }
    expect(started).not.toContain("https://cdn.example/later.m3u8");
  });
});
