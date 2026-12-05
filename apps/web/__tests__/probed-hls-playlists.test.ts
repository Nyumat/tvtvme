// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/scrape/play/[token]/[asset]/route";
import {
  buildScrapePlayUrl,
  extractScrapePlaybackTokenFromPlayUrl,
} from "@/lib/scrape/playback";
import { fetchScrapePlaybackUpstream } from "@/lib/scrape/playback-fetch";
import { probeScrapePlaybackPath } from "@/lib/scrape/playback-probe";
import { PROBED_PLAYLIST_MAX_BYTES } from "@/lib/scrape/probed-hls-playlists";

vi.mock("@/lib/scrape/playback-fetch", () => ({
  fetchScrapePlaybackUpstream: vi.fn(),
}));

const upstream = vi.mocked(fetchScrapePlaybackUpstream);
const root = {
  url: "https://cdn.example/master.m3u8",
  referer: "https://embed.example/",
};
const child = { ...root, url: "https://cdn.example/high/media.m3u8" };
const master =
  "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080\nhigh/media.m3u8";
const media =
  "#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nfirst.ts\n#EXT-X-ENDLIST";

function playlist(body: string) {
  return new Response(body, {
    headers: { "Content-Type": "application/vnd.apple.mpegurl" },
  });
}

function play(
  payload: Parameters<typeof buildScrapePlayUrl>[0],
  headers?: HeadersInit,
) {
  vi.stubEnv("AUTH_SECRET", "probed-hls-test");
  const path = buildScrapePlayUrl(payload);
  const token = extractScrapePlaybackTokenFromPlayUrl(path);
  if (!token) throw new Error("Missing playback token");
  return GET(new Request(`https://app.example${path}`, { headers }), {
    params: Promise.resolve({ token, asset: "asset.m3u8" }),
  });
}

afterEach(() => {
  upstream.mockReset();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it("serves the validated master and child through the signed play route once", async () => {
  upstream
    .mockResolvedValueOnce(playlist(master))
    .mockResolvedValueOnce(playlist(media))
    .mockResolvedValueOnce(new Response(Uint8Array.of(0x47, 0, 0, 0)));
  const measured: { maxVideoHeight?: number } = {};
  expect(await probeScrapePlaybackPath(root, "hls", { measured })).toBe(true);
  expect(measured.maxVideoHeight).toBe(1080);

  for (const [payload, expected] of [
    [root, "1920x1080"],
    [child, "#EXT-X-ENDLIST"],
  ] as const) {
    const response = await play(payload);
    expect(response.headers.get("Server-Timing")).toBe("hls-probe;desc=hit");
    const body = await response.text();
    expect(body).toContain(expected);
    expect(body).toContain("/api/scrape/play/");
    expect(body).not.toContain("https://cdn.example");
  }
  expect(upstream).toHaveBeenCalledTimes(3);
  expect(upstream).toHaveBeenLastCalledWith(
    "https://cdn.example/high/first.ts",
    root.referer,
    expect.objectContaining({ rangeHeader: "bytes=0-1023" }),
  );
  upstream.mockResolvedValueOnce(playlist(master));
  expect((await play(root)).headers.get("Server-Timing")).toBeNull();
  expect(upstream).toHaveBeenCalledTimes(4);
});

it("serves a long media playlist the probe already downloaded", async () => {
  const segment =
    "\n#EXTINF:4.000,\nhttps://cdn.example/high/s.jpg?t=abcdefghijklmnopqrstuvwxyz0123456789";
  const body = `${media.replace("\n#EXT-X-ENDLIST", "")}${segment.repeat(2500)}\n#EXT-X-ENDLIST`;
  expect(Buffer.byteLength(body)).toBeGreaterThan(64_000);
  expect(Buffer.byteLength(body)).toBeLessThan(PROBED_PLAYLIST_MAX_BYTES);
  const payload = {
    ...child,
    url: "https://cdn.example/high/long-media.m3u8",
  };
  upstream.mockResolvedValueOnce(playlist(body));
  expect(
    await probeScrapePlaybackPath(payload, "hls", { skipSegmentProof: true }),
  ).toBe(true);
  const response = await play(payload);
  expect(response.headers.get("Server-Timing")).toBe("hls-probe;desc=hit");
  expect(await response.text()).toContain("#EXT-X-ENDLIST");
  expect(upstream).toHaveBeenCalledTimes(1);
});

it.each([
  ["live", media.replace("\n#EXT-X-ENDLIST", ""), true],
  ["oversized", media + "\n#" + "x".repeat(PROBED_PLAYLIST_MAX_BYTES), true],
  ["failed proof", media, false],
])(
  "fetches upstream normally for a %s playlist",
  async (label, body, skipSegmentProof) => {
    const payload = {
      ...child,
      url: `${child.url}?test=${encodeURIComponent(label)}`,
    };
    upstream.mockResolvedValueOnce(playlist(body));
    if (!skipSegmentProof)
      upstream.mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect(
      await probeScrapePlaybackPath(payload, "hls", { skipSegmentProof }),
    ).toBe(skipSegmentProof);
    upstream.mockResolvedValueOnce(playlist(media));
    expect((await play(payload)).headers.get("Server-Timing")).toBeNull();
    expect(upstream).toHaveBeenCalledTimes(skipSegmentProof ? 2 : 3);
  },
);

it("preserves referer, cookies, range requests and expiry", async () => {
  const payload = { ...child, cookies: "session=warm" };
  vi.useFakeTimers({ toFake: ["Date"] });
  upstream.mockResolvedValueOnce(playlist(media));
  expect(
    await probeScrapePlaybackPath(payload, "hls", { skipSegmentProof: true }),
  ).toBe(true);
  for (let i = 0; i < 3; i++) upstream.mockResolvedValueOnce(playlist(media));
  for (const response of [
    await play({ ...payload, cookies: "session=other" }),
    await play({ ...payload, referer: "https://other.example/" }),
    await play(payload, { Range: "bytes=0-511" }),
  ]) {
    expect(response.headers.get("Server-Timing")).toBeNull();
  }
  expect(upstream).toHaveBeenCalledTimes(4);
  vi.setSystemTime(Date.now() + 16_000);
  upstream.mockResolvedValueOnce(playlist(media));
  expect((await play(payload)).headers.get("Server-Timing")).toBeNull();
  expect(upstream).toHaveBeenCalledTimes(5);
});
