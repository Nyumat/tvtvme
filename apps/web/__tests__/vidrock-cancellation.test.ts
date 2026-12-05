import { createCipheriv } from "node:crypto";
import { expect, it, vi } from "vitest";
import { scrapeFetch, scrapeFetchText } from "@/lib/scrape/fetch";
import { probeScrapePlaybackPath } from "@/lib/scrape/playback-probe";
import { scrapeVidrock } from "@/lib/scrape/providers/vidrock";
vi.mock("@/lib/scrape/fetch", () => ({
  scrapeFetchText: vi.fn(),
  scrapeFetch: vi.fn(),
  cancelResponseBody: vi.fn(),
}));
vi.mock("@/lib/scrape/playback-probe", () => ({
  SCRAPE_PLAY_PROBE_TIMEOUT_MS: 8000,
  SCRAPE_PLAY_PROBE_RETRY_ATTEMPTS: 1,
  probeScrapePlaybackPath: vi.fn(),
}));
const encrypt = (url: string) => {
  const key = Buffer.from(
    "7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f",
    "hex",
  );
  const iv = Buffer.alloc(12, 1),
    cipher = createCipheriv("aes-256-gcm", key, iv);
  return Buffer.concat([
    iv,
    cipher.update(url),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString("base64url");
};
it("passes request cancellation upstream and aborts losing candidate probes after a win", async () => {
  const request = new AbortController();
  vi.mocked(scrapeFetchText).mockResolvedValue({
    status: 200,
    text: JSON.stringify({
      Orion: { type: "hls", url: encrypt("https://cdn.example/winner.m3u8") },
      Luna: { type: "hls", url: encrypt("https://cdn.example/loser.m3u8") },
    }),
  });
  let loserCancelled = false;
  vi.mocked(probeScrapePlaybackPath).mockImplementation(
    async (payload, _kind, options) => {
      if (payload.url.includes("winner")) return true;
      return new Promise((resolve) => {
        const abort = () => {
          loserCancelled = true;
          resolve(false);
        };
        if (options?.signal?.aborted) abort();
        else options?.signal?.addEventListener("abort", abort, { once: true });
      });
    },
  );
  const result = await scrapeVidrock({
    mediaType: "movie",
    tmdbId: 10947,
    signal: request.signal,
  });
  expect(result).toMatchObject({
    ok: true,
    streamUrl: "https://cdn.example/winner.m3u8",
    validated: true,
  });
  expect(vi.mocked(scrapeFetchText).mock.calls.at(-1)?.[2]?.signal).toBe(
    request.signal,
  );
  expect(loserCancelled).toBe(true);
});
it("does not start candidate probes when the caller has already cancelled", async () => {
  vi.mocked(probeScrapePlaybackPath).mockClear();
  const request = new AbortController();
  request.abort();
  vi.mocked(scrapeFetchText).mockImplementation(
    async (_url, _headers, options) => {
      options?.signal?.throwIfAborted();
      return { status: 200, text: "{}" };
    },
  );
  const result = await scrapeVidrock({
    mediaType: "movie",
    tmdbId: 10947,
    signal: request.signal,
  });
  expect(result.ok).toBe(false);
  expect(probeScrapePlaybackPath).not.toHaveBeenCalled();
});

it("starts a later candidate after 250ms even when the first three hang", async () => {
  vi.useFakeTimers();
  try {
    vi.mocked(probeScrapePlaybackPath).mockClear();
    vi.mocked(scrapeFetchText).mockResolvedValue({
      status: 200,
      text: JSON.stringify(
        Object.fromEntries(
          ["Orion", "Luna", "Other", "Last"].map((name) => [
            name,
            {
              type: "hls",
              url: encrypt(`https://cdn.example/${name}.m3u8`),
            },
          ]),
        ),
      ),
    });
    vi.mocked(probeScrapePlaybackPath).mockImplementation(
      async (payload, _kind, options) => {
        if (payload.url.includes("Last")) {
          if (options?.measured) {
            options.measured.maxVideoHeight = 1080;
          }
          return true;
        }
        return new Promise((resolve) => {
          options?.signal?.addEventListener("abort", () => resolve(false), {
            once: true,
          });
        });
      },
    );
    const result = scrapeVidrock({ mediaType: "movie", tmdbId: 10947 });
    await vi.advanceTimersByTimeAsync(249);
    expect(probeScrapePlaybackPath).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toMatchObject({
      ok: true,
      streamUrl: "https://cdn.example/Last.m3u8",
    });
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("does not spend candidate slots probing duplicate URLs", async () => {
  vi.mocked(probeScrapePlaybackPath).mockClear().mockResolvedValue(true);
  const url = encrypt("https://cdn.example/shared.m3u8");
  vi.mocked(scrapeFetchText).mockResolvedValue({
    status: 200,
    text: JSON.stringify({
      Orion: { type: "hls", url },
      Luna: { type: "hls", url },
    }),
  });
  await expect(
    scrapeVidrock({ mediaType: "movie", tmdbId: 10947 }),
  ).resolves.toMatchObject({ ok: true });
  expect(probeScrapePlaybackPath).toHaveBeenCalledTimes(1);
});

it("validates a playlist returned by an MP4 slot as HLS and reuses its body", async () => {
  vi.mocked(probeScrapePlaybackPath).mockClear().mockResolvedValue(true);
  const url = "https://cdn.example/playlist/movie";
  const body = "#EXTM3U\n#EXTINF:6,\nsegment.ts\n#EXT-X-ENDLIST\n";
  vi.mocked(scrapeFetchText).mockResolvedValue({
    status: 200,
    text: JSON.stringify({ Astra: { type: "mp4", url: encrypt(url) } }),
  });
  vi.mocked(scrapeFetch).mockResolvedValue(new Response(body));
  await expect(
    scrapeVidrock({ mediaType: "movie", tmdbId: 10947 }),
  ).resolves.toMatchObject({ ok: true });
  expect(probeScrapePlaybackPath).toHaveBeenCalledWith(
    { url, referer: "https://vidrock.net/" },
    "hls",
    expect.objectContaining({ playlistBody: body }),
  );
});

it("keeps probing a direct MP4 URL as MP4 even when its slot claims HLS", async () => {
  vi.mocked(probeScrapePlaybackPath).mockClear().mockResolvedValue(true);
  const url = "https://cdn.example/movie.mp4?token=example";
  vi.mocked(scrapeFetchText).mockResolvedValue({
    status: 200,
    text: JSON.stringify({ Orion: { type: "hls", url: encrypt(url) } }),
  });
  await expect(
    scrapeVidrock({ mediaType: "movie", tmdbId: 10947 }),
  ).resolves.toMatchObject({ ok: true });
  expect(probeScrapePlaybackPath).toHaveBeenCalledWith(
    { url, referer: "https://vidrock.net/" },
    "mp4",
    expect.any(Object),
  );
});

it("cancels stalled probes and the pending hedge when the caller leaves", async () => {
  vi.useFakeTimers();
  try {
    vi.mocked(probeScrapePlaybackPath).mockClear();
    vi.mocked(scrapeFetchText).mockResolvedValue({
      status: 200,
      text: JSON.stringify(
        Object.fromEntries(
          Array.from({ length: 8 }, (_, index) => [
            `Source${index}`,
            { type: "hls", url: encrypt(`https://cdn.example/${index}.m3u8`) },
          ]),
        ),
      ),
    });
    const signals: AbortSignal[] = [];
    vi.mocked(probeScrapePlaybackPath).mockImplementation(
      async (_payload, _kind, options) => {
        if (options?.signal) signals.push(options.signal);
        return new Promise(() => {
          // Deliberately uncooperative upstream.
        });
      },
    );
    const caller = new AbortController();
    const result = scrapeVidrock({
      mediaType: "movie",
      tmdbId: 10947,
      signal: caller.signal,
    });
    await vi.advanceTimersByTimeAsync(249);
    caller.abort();
    await expect(result).resolves.toMatchObject({ ok: false });
    await vi.advanceTimersByTimeAsync(1000);
    expect(signals).toHaveLength(3);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
