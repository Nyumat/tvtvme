import { afterEach, expect, it, vi } from "vitest";
import {
  applyBingrSealedKeystream,
  scrapeBingr,
  type BingrSealedStream,
} from "@/lib/scrape/providers/bingr";
import { scrapeFetch } from "@/lib/scrape/fetch";
import { buildScrapeQualityPlayOptions } from "@/lib/scrape/player-sources";

vi.mock("@/lib/scrape/fetch", () => ({
  scrapeFetch: vi.fn(),
  cancelResponseBody: vi.fn(),
}));
afterEach(() => vi.resetAllMocks());

const sealStreams = (streams: BingrSealedStream[]): string => {
  const nonce = new Uint8Array(12);
  const plain = new TextEncoder().encode(JSON.stringify({ streams }));
  applyBingrSealedKeystream(plain, nonce);
  return `v1.${Buffer.concat([nonce, plain]).toString("base64url")}`;
};
const seal = (url: string): string => sealStreams([{ type: "hls", url }]);

it.each(["separate audio", "muxed audio", "single quality"])(
  "keeps the Bingr master only when audio is a separate group (%s)",
  async (kind) => {
    const masterUrl = "https://example.test/master.m3u8";
    const audio =
      kind === "separate audio"
        ? '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",URI="audio.m3u8"\n'
        : "";
    const attributes = audio ? ',AUDIO="audio"' : "";
    const master = `#EXTM3U\n${audio}#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080${attributes}\n1080.m3u8\n${kind !== "single quality" ? `#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1280x720${attributes}\n720.m3u8\n` : ""}`;
    vi.mocked(scrapeFetch)
      .mockResolvedValueOnce(
        new Response(`<script>${seal(masterUrl)}</script>`),
      )
      .mockResolvedValueOnce(new Response(master))
      .mockResolvedValueOnce(new Response("#EXTM3U\n#EXTINF:10,\nvideo.ts\n"));
    const result = await scrapeBingr({ mediaType: "movie", tmdbId: 157336 });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("Expected playable Bingr source");
    const playUrl =
      kind === "separate audio" ? masterUrl : "https://example.test/1080.m3u8";
    expect(result.streamUrl).toBe(playUrl);
    expect(result.maxVideoHeight).toBe(1080);
    expect(result.qualities).toBeUndefined();
    expect(
      buildScrapeQualityPlayOptions(
        result.streamUrl,
        result.qualities,
        result.referer,
      ),
    ).toEqual([expect.objectContaining({ playUrl })]);
  },
);

it("ignores a fake 1080 tiles rung and keeps the audio master at 720", async () => {
  const masterUrl =
    "https://img.rousav.tech/media/aca37f00d93115879324/index.m3u8";
  const master = [
    "#EXTM3U",
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="English",LANGUAGE="en",DEFAULT=YES,URI="audio.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,AUDIO="aac"',
    "tiles.m3u8",
    '#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720,AUDIO="aac",DEFAULT=YES',
    "video_720p.m3u8",
    '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=854x480,AUDIO="aac"',
    "video_480p.m3u8",
  ].join("\n");
  vi.mocked(scrapeFetch)
    .mockResolvedValueOnce(new Response(`<script>${seal(masterUrl)}</script>`))
    .mockResolvedValueOnce(new Response(master))
    .mockResolvedValueOnce(new Response("#EXTM3U\n#EXTINF:4,\nseg.ts\n"));
  const result = await scrapeBingr({ mediaType: "movie", tmdbId: 157336 });
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error("Expected playable Bingr source");
  expect(result.streamUrl).toBe(masterUrl);
  expect(result.maxVideoHeight).toBe(720);
  expect(result.qualities).toBeUndefined();
});

it.each(["en", undefined])(
  "preserves Original as the selected audio version with catalog language %s",
  async (originalAudioLang) => {
    const original = "https://example.test/original_720_video/master.m3u8";
    const french = "https://example.test/french_2160_video/master.m3u8";
    const lowerOriginal = "https://example.test/original_2160_low/master.m3u8";
    const streams = [
      { type: "hls", language: "French", url: french, quality: "1080" },
      {
        type: "hls",
        language: "Original",
        url: lowerOriginal,
        quality: "2160",
      },
      { type: "hls", language: "Original", url: original, quality: "720" },
    ];
    vi.mocked(scrapeFetch).mockImplementation(async (source) => {
      const url = String(source);
      if (url.includes("/watch/"))
        return new Response(`<script>${sealStreams(streams)}</script>`);
      if (url.endsWith("master.m3u8")) {
        const height =
          url === original ? 720 : url === lowerOriginal ? 480 : 1080;
        return new Response(
          `#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Audio",URI="audio.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1280x${height},AUDIO="audio"\nvideo.m3u8\n`,
        );
      }
      return new Response("#EXTM3U\n#EXTINF:4,\nseg.ts\n");
    });
    const result = await scrapeBingr({
      mediaType: "movie",
      tmdbId: 475557,
      originalAudioLang,
      preferredAudioLang: "en",
    });
    const lang = originalAudioLang ?? "original";
    expect(result).toMatchObject({
      ok: true,
      streamUrl: original,
      maxVideoHeight: 720,
      defaultAudioLang: lang,
      audioVersions: expect.arrayContaining([
        expect.objectContaining({ lang, url: original }),
        expect.objectContaining({ lang: "fr", url: french }),
      ]),
    });
  },
);

it("plays labeled English ahead of taller Hindi and an unlabeled file", async () => {
  const english = "https://example.test/english/master.m3u8";
  const hindi = "https://example.test/hindi/master.m3u8";
  const unlabeled = "https://example.test/foreign/master.m3u8";
  const streams = [
    { type: "hls", language: "Hindi", url: hindi, quality: "2160" },
    { type: "hls", url: unlabeled, quality: "1080" },
    { type: "hls", language: "English", url: english, quality: "720" },
  ];
  const fetched: string[] = [];
  vi.mocked(scrapeFetch).mockImplementation(async (source) => {
    const url = String(source);
    fetched.push(url);
    if (url.includes("/watch/")) {
      return new Response(`<script>${sealStreams(streams)}</script>`);
    }
    if (url.endsWith("master.m3u8")) {
      const height = url === hindi ? 2160 : url === unlabeled ? 1080 : 720;
      const audioLine =
        url === english
          ? '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",LANGUAGE="en",URI="en.m3u8"'
          : '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Hindi",LANGUAGE="hi",DEFAULT=YES,URI="hi.m3u8"';
      return new Response(
        `#EXTM3U\n${audioLine}\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1280x${height},AUDIO="audio"\nvideo.m3u8\n`,
      );
    }
    return new Response("#EXTM3U\n#EXTINF:4,\nseg.ts\n");
  });

  const result = await scrapeBingr({
    mediaType: "movie",
    tmdbId: 734253,
    originalAudioLang: "hi",
    preferredAudioLang: "hi",
  });

  expect(result).toMatchObject({
    ok: true,
    streamUrl: english,
    defaultAudioLang: "en",
    audioVersions: expect.arrayContaining([
      expect.objectContaining({ lang: "en", url: english }),
      expect.objectContaining({ lang: "hi", url: hindi }),
    ]),
  });
  expect(fetched.some((url) => url === hindi || url === unlabeled)).toBe(false);
});
