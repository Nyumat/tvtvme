// @vitest-environment node
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as serveWasm } from "@/app/api/scrape/dolby/[asset]/route";
import { GET as serveSegment } from "@/app/api/scrape/play/[token]/[asset]/route";
import {
  buildScrapePlayUrl,
  decodeScrapePlaybackToken,
  extractScrapePlaybackTokenFromPlayUrl,
  rewriteManifestPlaylist,
} from "@/lib/scrape/playback";
import { fetchScrapePlaybackUpstream } from "@/lib/scrape/playback-fetch";
import {
  DOLBY_FALLBACK_HEADER,
  dolbyToAacArgs,
  VIDROCK_REFERER,
} from "@/lib/scrape/vidrock-dolby";
import { hasSingleDolbyTrack } from "@/lib/scrape/vidrock-dolby-server";

vi.mock("@/lib/scrape/playback-fetch", () => ({
  fetchScrapePlaybackUpstream: vi.fn(),
}));

const URL = "https://cdn.example/720p/index.m3u8";
const MEDIA = "#EXTM3U\n#EXTINF:4,\n0.jpg\n#EXT-X-ENDLIST";
const ffmpegAvailable =
  spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0 &&
  spawnSync("ffprobe", ["-version"], { stdio: "ignore" }).status === 0;

afterEach(() => vi.unstubAllEnvs());

it("returns a non-cacheable error for a mislabeled HLS response", async () => {
  vi.stubEnv("AUTH_SECRET", "invalid-hls-manifest-test");
  const path = buildScrapePlayUrl({ url: URL });
  const token = extractScrapePlaybackTokenFromPlayUrl(path);
  if (!token) throw new Error("Missing playback token");

  vi.mocked(fetchScrapePlaybackUpstream).mockResolvedValueOnce(
    new Response('{"error":"playlist unavailable"}', {
      headers: { "Content-Type": "application/vnd.apple.mpegurl" },
    }),
  );
  const response = await serveSegment(
    new Request(`https://app.example${path}`),
    {
      params: Promise.resolve({ token, asset: "asset.m3u8" }),
    },
  );

  expect(response.status).toBe(502);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
});

describe("VidRock Dolby audio", () => {
  it("signs the repair intent onto clear whole-segment playlists", () => {
    vi.stubEnv("AUTH_SECRET", "vidrock-dolby-test");
    const [segment] = rewriteManifestPlaylist(MEDIA, URL, VIDROCK_REFERER)
      .split("\n")
      .filter((line) => line.startsWith("/api/"));

    expect(segment).toContain("?nf_dolby=1");
    const token = extractScrapePlaybackTokenFromPlayUrl(segment);
    expect(token && decodeScrapePlaybackToken(token)).toMatchObject({
      url: "https://cdn.example/720p/0.jpg",
      vidrockDolbySegment: true,
    });
  });

  it("leaves other providers, encrypted HLS and byte ranges alone", () => {
    vi.stubEnv("AUTH_SECRET", "vidrock-dolby-test");
    for (const tag of [
      '#EXT-X-KEY:METHOD=AES-128,URI="key"',
      '#EXT-X-MAP:URI="init.mp4"',
      "#EXT-X-BYTERANGE:400@0",
    ]) {
      expect(
        rewriteManifestPlaylist(
          MEDIA.replace("#EXTINF", `${tag}\n#EXTINF`),
          URL,
          VIDROCK_REFERER,
        ),
      ).not.toContain("nf_dolby");
    }
    expect(
      rewriteManifestPlaylist(MEDIA, URL, "https://another.example/"),
    ).not.toContain("nf_dolby");
  });

  it.skipIf(!ffmpegAvailable).each(["ac3", "eac3"])(
    "converts a real %s segment to AAC on the server or in the WASM worker while copying the video",
    async (codec) => {
      const input = execFileSync("ffmpeg", [
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=size=64x64:rate=12",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:sample_rate=48000",
        "-t",
        "1",
        "-c:v",
        "libx264",
        "-c:a",
        codec,
        "-output_ts_offset",
        "125",
        "-f",
        "mpegts",
        "pipe:1",
      ]);
      expect(hasSingleDolbyTrack(input)).toBe(true);

      const probeVideo = (bytes: Uint8Array) =>
        execFileSync(
          "ffprobe",
          [
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_packets",
            "-show_data_hash",
            "sha256",
            "-show_entries",
            "packet=pts,dts,data_hash",
            "-of",
            "compact",
            "pipe:0",
          ],
          { input: bytes, encoding: "utf8" },
        );
      const assertConverted = (converted: Uint8Array) => {
        expect(
          execFileSync(
            "ffprobe",
            [
              "-v",
              "error",
              "-select_streams",
              "a:0",
              "-show_entries",
              "stream=codec_name,channels",
              "-of",
              "compact",
              "pipe:0",
            ],
            { input: converted, encoding: "utf8" },
          ),
        ).toContain("codec_name=aac|channels=2");
        expect(probeVideo(converted)).toBe(probeVideo(input));
      };

      vi.stubEnv("AUTH_SECRET", "vidrock-dolby-test");
      const segment = buildScrapePlayUrl({
        url: "https://cdn.example/720p/0.jpg",
        referer: VIDROCK_REFERER,
        vidrockDolbySegment: true,
      });
      const token = extractScrapePlaybackTokenFromPlayUrl(segment);
      if (!token) throw new Error("Missing signed segment");
      const mockedFetch = vi.mocked(fetchScrapePlaybackUpstream);
      const loadSegment = () => {
        mockedFetch.mockResolvedValueOnce(
          new Response(input, {
            headers: { "Content-Type": "video/mp2t" },
          }),
        );
        return serveSegment(new Request(`https://app.example${segment}`), {
          params: Promise.resolve({ token, asset: "asset.jpg" }),
        });
      };
      const native = await loadSegment();
      expect(native.status).toBe(200);
      expect(native.headers.has(DOLBY_FALLBACK_HEADER)).toBe(false);
      assertConverted(new Uint8Array(await native.arrayBuffer()));

      vi.stubEnv("PATH", "");
      const fallback = await loadSegment();
      vi.unstubAllEnvs();
      expect(fallback.status).toBe(200);
      expect(fallback.headers.get(DOLBY_FALLBACK_HEADER)).toBe("1");
      const original = await fallback.arrayBuffer();
      expect(new Uint8Array(original)).toEqual(new Uint8Array(input));

      const assetRequest = new Request(
        "https://app.example/api/scrape/dolby/ffmpeg-core.js",
      );
      const js = await serveWasm(assetRequest, {
        params: Promise.resolve({ asset: "ffmpeg-core.js" }),
      });
      expect(js.headers.get("Content-Type")).toBe("text/javascript");
      const source = await js.text();
      const context = createContext({
        location: { href: "https://app.example/dolby-aac-worker.js" },
        URL: globalThis.URL,
        atob,
        btoa,
        WebAssembly,
        performance,
        setTimeout,
        clearTimeout,
        TextDecoder,
        TextEncoder,
        console,
        fetch: (url: string) =>
          serveWasm(new Request(url), {
            params: Promise.resolve({
              asset: new globalThis.URL(url).pathname.split("/").pop() ?? "",
            }),
          }),
        importScripts: () => runInContext(source, context),
      });
      context.self = context;
      runInContext(readFileSync("public/dolby-aac-worker.js", "utf8"), context);
      const browser = await new Promise<ArrayBuffer | null>((resolve) => {
        context.onmessage({
          data: {
            input: original,
            args: dolbyToAacArgs("input.ts", "output.ts"),
          },
          ports: [{ postMessage: resolve, close: vi.fn() }],
        });
      });
      expect(browser).not.toBeNull();
      if (browser) assertConverted(new Uint8Array(browser));
    },
    15_000,
  );
});
