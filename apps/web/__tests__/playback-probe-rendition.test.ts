import { afterEach, describe, expect, it, vi } from "vitest";
import * as playbackFetch from "@/lib/scrape/playback-fetch";
import { probeScrapePlaybackPath } from "@/lib/scrape/playback-probe";

const fetchUpstream = vi.spyOn(playbackFetch, "fetchScrapePlaybackUpstream");

afterEach(() => {
  fetchUpstream.mockReset();
});

const hlsHeaders = { "content-type": "application/vnd.apple.mpegurl" };

const playlist = (body: string) => new Response(body, { headers: hlsHeaders });

const segment = () => new Response(new Uint8Array([0x47, 0x00, 0x00, 0x00]));

const mediaPlaylist = (language: string | null, segmentUrl: string) =>
  [
    "#EXTM3U",
    "#EXT-X-TARGETDURATION:4",
    language
      ? `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="${language}",LANGUAGE="${language}",NAME="${language}",DEFAULT=YES`
      : null,
    "#EXTINF:4,",
    segmentUrl,
    "#EXT-X-ENDLIST",
  ]
    .filter((line): line is string => Boolean(line))
    .join("\n");

describe("probeScrapePlaybackPath rendition measurement", () => {
  it("publishes the 720 English rendition, not the 1080 Japanese sibling", async () => {
    const masterUrl = "https://cdn.example/master.m3u8";
    const japaneseUrl = "https://cdn.example/1080/index.m3u8";
    const englishUrl = "https://cdn.example/720/index.m3u8";
    const japaneseSegment = "https://cdn.example/1080/seg.ts";
    const englishSegment = "https://cdn.example/720/seg.ts";
    const bodies: Record<string, string> = {
      [masterUrl]: [
        "#EXTM3U",
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="ja",LANGUAGE="ja",NAME="Japanese",URI="audio/ja.m3u8"',
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="en",LANGUAGE="en",NAME="English",URI="audio/en.m3u8"',
        '#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,AUDIO="ja"',
        japaneseUrl,
        '#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720,AUDIO="en"',
        englishUrl,
      ].join("\n"),
      [japaneseUrl]: mediaPlaylist("ja", japaneseSegment),
      [englishUrl]: mediaPlaylist("en", englishSegment),
    };

    fetchUpstream.mockImplementation(async (url) => {
      const body = bodies[url];
      if (body) return playlist(body);
      if (url === japaneseSegment || url === englishSegment) return segment();
      return new Response(null, { status: 404 });
    });

    const measured: {
      maxVideoHeight?: number;
      audioLanguages?: string[];
      playableUrl?: string;
    } = {};
    expect(
      await probeScrapePlaybackPath({ url: masterUrl }, "hls", { measured }),
    ).toBe(true);
    expect(measured.maxVideoHeight).toBe(720);
    expect(measured.audioLanguages).toEqual(["en"]);
    expect(measured.playableUrl).toBe(englishUrl);
    expect(fetchUpstream.mock.calls.map(([url]) => url)).toContain(
      englishSegment,
    );
  });

  it("does not pair a 1080 rendition with English that exists only below 720", async () => {
    const masterUrl = "https://cdn.example/foreign-master.m3u8";
    const hdUrl = "https://cdn.example/1080/index.m3u8";
    const lowUrl = "https://cdn.example/480/index.m3u8";
    const hdSegment = "https://cdn.example/1080/seg.ts";
    const lowSegment = "https://cdn.example/480/seg.ts";
    const bodies: Record<string, string> = {
      [masterUrl]: [
        "#EXTM3U",
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="en",LANGUAGE="en",NAME="English",DEFAULT=YES,URI="audio/en.m3u8"',
        "#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080",
        hdUrl,
        '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=854x480,AUDIO="en"',
        lowUrl,
      ].join("\n"),
      [hdUrl]: mediaPlaylist(null, hdSegment),
      [lowUrl]: mediaPlaylist("en", lowSegment),
    };

    fetchUpstream.mockImplementation(async (url) => {
      const body = bodies[url];
      if (body) return playlist(body);
      if (url === hdSegment || url === lowSegment) return segment();
      return new Response(null, { status: 404 });
    });

    const measured: {
      maxVideoHeight?: number;
      audioLanguages?: string[];
      playableUrl?: string;
    } = {};
    expect(
      await probeScrapePlaybackPath({ url: masterUrl }, "hls", { measured }),
    ).toBe(true);
    expect(measured.maxVideoHeight).toBe(1080);
    expect(measured.audioLanguages).toBeUndefined();
    expect(measured.playableUrl).toBe(hdUrl);
    expect(fetchUpstream.mock.calls.map(([url]) => url)).not.toContain(lowUrl);
  });

  it("reads a /720/ rung from the proved playlist path when RESOLUTION is missing", async () => {
    const masterUrl = "https://cdn.example/norez/master.m3u8";
    const mediaUrl = "https://cdn.example/hls/720/index.m3u8";
    const segmentUrl = "https://cdn.example/hls/720/seg.ts";
    const bodies: Record<string, string> = {
      [masterUrl]: [
        "#EXTM3U",
        "#EXT-X-STREAM-INF:BANDWIDTH=2500000",
        mediaUrl,
      ].join("\n"),
      [mediaUrl]: mediaPlaylist(null, segmentUrl),
    };

    fetchUpstream.mockImplementation(async (url) => {
      const body = bodies[url];
      if (body) return playlist(body);
      if (url === segmentUrl) return segment();
      return new Response(null, { status: 404 });
    });

    const measured: { maxVideoHeight?: number; playableUrl?: string } = {};
    expect(
      await probeScrapePlaybackPath({ url: masterUrl }, "hls", { measured }),
    ).toBe(true);
    expect(measured.maxVideoHeight).toBe(720);
    expect(measured.playableUrl).toBe(mediaUrl);
  });

  it("reads a /720/ rung nested in a proxy playlist query", async () => {
    const mediaUrl = "https://cdn.example/hls/720/index.m3u8";
    const masterUrl = `https://proxy.example/api/proxy/master.m3u8?url=${encodeURIComponent(mediaUrl)}`;
    const segmentUrl = "https://cdn.example/hls/720/seg.ts";
    const bodies: Record<string, string> = {
      [masterUrl]: mediaPlaylist(null, segmentUrl),
    };

    fetchUpstream.mockImplementation(async (url) => {
      const body = bodies[url];
      if (body) return playlist(body);
      if (url === segmentUrl) return segment();
      return new Response(null, { status: 404 });
    });

    const measured: { maxVideoHeight?: number; playableUrl?: string } = {};
    expect(
      await probeScrapePlaybackPath({ url: masterUrl }, "hls", { measured }),
    ).toBe(true);
    expect(measured.maxVideoHeight).toBe(720);
    expect(measured.playableUrl).toBe(masterUrl);
  });
});
