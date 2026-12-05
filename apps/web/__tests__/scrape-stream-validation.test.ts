import { describe, expect, it, vi } from "vitest";
import * as playbackFetch from "@/lib/scrape/playback-fetch";
import { probeScrapePlaybackPath } from "@/lib/scrape/playback-probe";

import {
  isValidHlsAssetResponse,
  resolveStreamReferers,
  resolveValidateStreamDepths,
} from "@/lib/scrape/validate-stream";
import { extractHlsProbeTargets } from "@/lib/scrape/hls-probe-targets";
import { countHlsMediaRenditions } from "@/lib/scrape/hls-media-renditions";
import { isTokenizedHlsMaster } from "@/lib/scrape/stream-url-patterns";

/** 67-byte 1×1 PNG prefix, then two MPEG-TS packets. Matches the 2Embed CDN shape. */
const pngWrappedTransportStream = (): Uint8Array => {
  const png = new Uint8Array(67);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  png[11] = 13;
  png.set([0x49, 0x48, 0x44, 0x52], 12);
  png[36] = 10;
  png.set([0x74, 0x45, 0x58, 0x74], 37);
  png.set([0x49, 0x45, 0x4e, 0x44], 59);
  const bytes = new Uint8Array(67 + 188 * 2);
  bytes.set(png, 0);
  bytes[67] = 0x47;
  bytes[67 + 188] = 0x47;
  return bytes;
};

describe("scrape stream validation", () => {
  it("proves a healthy HLS rendition after the first rendition fails", async () => {
    const url = "https://cdn.example/master.m3u8";
    const hls = {
      headers: { "content-type": "application/vnd.apple.mpegurl" },
    };
    const fetch = vi.spyOn(playbackFetch, "fetchScrapePlaybackUpstream");
    try {
      fetch
        .mockResolvedValueOnce(
          new Response(
            "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000\nbroken.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\nworking.m3u8",
            hls,
          ),
        )
        .mockResolvedValueOnce(new Response(null, { status: 404 }))
        .mockResolvedValueOnce(
          new Response("#EXTM3U\n#EXTINF:6,\nfirst.ts", hls),
        )
        .mockResolvedValueOnce(
          new Response(new Uint8Array([0x47, 0x40, 0, 0x10])),
        );
      expect(await probeScrapePlaybackPath({ url }, "hls")).toBe(true);
      expect(fetch.mock.calls.map(([request]) => request)).toEqual([
        url,
        "https://cdn.example/broken.m3u8",
        "https://cdn.example/working.m3u8",
        "https://cdn.example/first.ts",
      ]);
    } finally {
      fetch.mockRestore();
    }
  });
  it("follows the first rendition in a master playlist", () => {
    expect(
      extractHlsProbeTargets(
        [
          "#EXTM3U",
          "#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1920x1080",
          "1080/index.m3u8",
          "#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1280x720",
          "720/index.m3u8",
        ].join("\n"),
        "https://cdn.example/master.m3u8",
      ),
    ).toEqual({
      childPlaylist: "https://cdn.example/1080/index.m3u8",
      requiredAssets: [],
    });
  });

  it("inherits parent query tokens onto relative child playlists", () => {
    expect(
      extractHlsProbeTargets(
        [
          "#EXTM3U",
          "#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1920x1080",
          "index-f1-v1-a1.txt",
        ].join("\n"),
        "https://cdn.example/v4/cf-master.txt?t=token&e=123",
      ).childPlaylist,
    ).toBe("https://cdn.example/v4/index-f1-v1-a1.txt?t=token&e=123");
  });

  it("requires encryption, initialization, and media assets", () => {
    expect(
      extractHlsProbeTargets(
        [
          "#EXTM3U",
          '#EXT-X-KEY:METHOD=AES-128,URI="../keys/video.key"',
          '#EXT-X-MAP:URI="init.mp4"',
          "#EXTINF:6,",
          "segment-1.m4s",
        ].join("\n"),
        "https://cdn.example/video/playlist.m3u8",
      ),
    ).toEqual({
      childPlaylist: null,
      requiredAssets: [
        "https://cdn.example/keys/video.key",
        "https://cdn.example/video/init.mp4",
        "https://cdn.example/video/segment-1.m4s",
      ],
    });
  });

  it("does not mistake alternate audio for the primary video rendition", () => {
    expect(
      extractHlsProbeTargets(
        [
          "#EXTM3U",
          '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",URI="audio/index.m3u8"',
          '#EXT-X-STREAM-INF:BANDWIDTH=2000000,AUDIO="audio"',
          "video/index.m3u8",
        ].join("\n"),
        "https://cdn.example/master.m3u8",
      ).childPlaylist,
    ).toBe("https://cdn.example/video/index.m3u8");
  });

  it("detects tokenized HLS masters", () => {
    expect(
      isTokenizedHlsMaster("https://cdn.example/v4/cf-master.txt?t=abc&e=123"),
    ).toBe(true);
    expect(isTokenizedHlsMaster("https://cdn.example/playlist.m3u8")).toBe(
      false,
    );
  });

  it("defaults accept validation to full depth only", () => {
    expect(resolveValidateStreamDepths(undefined)).toEqual(["full"]);
    expect(resolveValidateStreamDepths("master")).toEqual(["master"]);
    expect(resolveValidateStreamDepths("full")).toEqual(["full"]);
  });

  it("orders embed/player referer before stream-origin referer", () => {
    expect(
      resolveStreamReferers(
        "https://vip.opstream16.com/path/index.m3u8",
        "https://vidnest.fun/",
      ),
    ).toEqual(["https://vidnest.fun/", "https://vip.opstream16.com/"]);

    // VidSrc: CDN origin can fetch the master but 403s segments; player referer
    // must win so playback does not inherit a playlist-only referer.
    expect(
      resolveStreamReferers(
        "https://comityofcognomen.site/pl/tokenized",
        "https://cloudorchestranova.com/",
      ),
    ).toEqual([
      "https://cloudorchestranova.com/",
      "https://comityofcognomen.site/",
    ]);
  });

  it("rejects VixSrc JSON stubs that are not real HLS playlists", async () => {
    const { validateStreamUrl } = await import("@/lib/scrape/validate-stream");

    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ playlist: "/dead" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    try {
      await expect(
        validateStreamUrl(
          "https://vixsrc.to/playlist/170060?token=abc&expires=1&h=1",
          "https://vixsrc.to/embed/1",
          "hls",
        ),
      ).resolves.toBe(false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("rejects image and HTML error bodies as HLS media", () => {
    expect(
      isValidHlsAssetResponse("image/gif", new TextEncoder().encode("GIF89a")),
    ).toBe(false);
    expect(
      isValidHlsAssetResponse(
        "application/octet-stream",
        new TextEncoder().encode('{"error":"segment unavailable"}'),
      ),
    ).toBe(false);
    expect(
      isValidHlsAssetResponse(
        "image/png",
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      ),
    ).toBe(false);
    expect(
      isValidHlsAssetResponse(
        "text/html; charset=utf-8",
        new TextEncoder().encode("<!doctype html>"),
      ),
    ).toBe(false);
    expect(
      isValidHlsAssetResponse(
        "image/jpeg",
        new Uint8Array([0x47, 0x40, 0x00, 0x10]),
      ),
    ).toBe(true);
    expect(
      isValidHlsAssetResponse(
        "application/octet-stream",
        new Uint8Array([1, 2, 3]),
      ),
    ).toBe(true);
    expect(
      isValidHlsAssetResponse("image/png", pngWrappedTransportStream()),
    ).toBe(true);
  });
});

describe("countHlsMediaRenditions", () => {
  it("counts distinct audio languages on a master playlist", () => {
    const body = [
      "#EXTM3U",
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Japanese",LANGUAGE="jpn",DEFAULT=YES,URI="audio/ja.m3u8"',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",LANGUAGE="eng",URI="audio/en.m3u8"',
      '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",URI="subs/en.m3u8"',
    ].join("\n");

    expect(countHlsMediaRenditions(body, "AUDIO")).toBe(2);
    expect(countHlsMediaRenditions(body, "SUBTITLES")).toBe(1);
  });

  it("returns zero when the playlist has no alternate audio", () => {
    expect(
      countHlsMediaRenditions(
        "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nindex.m3u8\n",
        "AUDIO",
      ),
    ).toBe(0);
  });
});
