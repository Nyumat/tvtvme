import { M3U8Parser } from "hls.js";
import { describe, expect, it } from "vitest";

import {
  NF_AUDIO_QUERY,
  buildInbandAudioMaster,
  inbandAudioPidFromUrl,
  rewriteMediaPlaylistAudioQuery,
  shouldSniffInbandAudio,
} from "@/lib/scrape/hls-inband-audio";

const audioTrack = (pid: number, lang: string | null) => ({
  pid,
  lang,
  streamType: 0x0f,
});

const mediaPlaylist = (uri: string) => `#EXTM3U\n#EXTINF:4,\n${uri}\n`;

const IMAGE_URI =
  "https://img.example/hls_mps/71833afd78ade2434da06215bc65a31de5a022d4/720/0.jpg?t=1";

const PLAYLIST_URL = "https://cdn.example/index.m3u8";

describe("in-band HLS audio", () => {
  it("uses nf_audio as the query key", () => {
    expect(NF_AUDIO_QUERY).toBe("nf_audio");
  });

  it("reads a PID from absolute and relative URLs", () => {
    expect(inbandAudioPidFromUrl("https://x/a.m3u8?nf_audio=260")).toBe(260);
    expect(inbandAudioPidFromUrl("seg.jpg?nf_audio=259")).toBe(259);
  });

  it.each([
    "https://x/a.m3u8?nf_audio=0",
    "https://x/a.m3u8?nf_audio=9000",
    "https://x/a.m3u8",
    "https://x/a.m3u8?nf_audio=eng",
  ])("returns null for %s", (url) => {
    expect(inbandAudioPidFromUrl(url)).toBeNull();
  });

  it("sniffs image media playlists and skips masters and ordinary VOD", () => {
    expect(shouldSniffInbandAudio(mediaPlaylist(IMAGE_URI))).toBe(true);
    expect(shouldSniffInbandAudio(mediaPlaylist("0.webp"))).toBe(true);
    expect(shouldSniffInbandAudio(mediaPlaylist("0.jpg"))).toBe(true);
    expect(
      shouldSniffInbandAudio(
        `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\n${IMAGE_URI}\n`,
      ),
    ).toBe(false);
    expect(
      shouldSniffInbandAudio(
        [
          "#EXTM3U",
          '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",LANGUAGE="eng",URI="0.jpg"',
          "#EXTINF:4,",
          IMAGE_URI,
        ].join("\n"),
      ),
    ).toBe(false);
    expect(shouldSniffInbandAudio(mediaPlaylist("segment.ts"))).toBe(false);
    expect(shouldSniffInbandAudio(mediaPlaylist("index.m3u8"))).toBe(false);
  });

  it("sniffs proxied playlists whose upstream is a disguised multi-audio file", () => {
    const tokenFor = (url: string) => {
      const body = Buffer.from(JSON.stringify({ url }), "utf8").toString(
        "base64url",
      );
      return `/api/scrape/play/${body}~sig/segment.ts`;
    };
    const hindiFirst = tokenFor(
      "https://img.example/hls_mps/df9974e648/720/0.jpg?t=1",
    );
    expect(shouldSniffInbandAudio(mediaPlaylist(hindiFirst))).toBe(true);
    expect(
      shouldSniffInbandAudio(
        mediaPlaylist("/api/scrape/play/not-a-token/segment.ts"),
        tokenFor("https://img1.example/hls_mps/abc/720/index.m3u8"),
      ),
    ).toBe(true);
    expect(
      shouldSniffInbandAudio(
        mediaPlaylist(tokenFor("https://cdn.example/video/segment.ts")),
      ),
    ).toBe(false);
  });

  it("builds an English-default master with a distinct URI per language", () => {
    const master = buildInbandAudioMaster(PLAYLIST_URL, [
      audioTrack(0x101, "hin"),
      audioTrack(0x102, "tam"),
      audioTrack(0x103, "tel"),
      audioTrack(0x104, "eng"),
    ]);
    expect(master).not.toBeNull();
    if (!master) return;

    const parsed = M3U8Parser.parseMasterPlaylist(master, PLAYLIST_URL);
    const audio =
      M3U8Parser.parseMasterPlaylistMedia(master, PLAYLIST_URL, parsed).AUDIO ??
      [];

    expect(audio).toHaveLength(4);
    expect(audio.map((track) => track.lang)).toEqual([
      "eng",
      "tam",
      "tel",
      "hin",
    ]);
    expect(new Set(audio.map((track) => track.url)).size).toBe(4);
    expect(audio.find((track) => track.lang === "eng")).toMatchObject({
      lang: "eng",
      default: true,
    });

    const lines = master.split(/\r?\n/);
    const englishLine = lines.find(
      (line) => line.startsWith("#EXT-X-MEDIA:") && /LANGUAGE="eng"/.test(line),
    );
    expect(englishLine).toContain("DEFAULT=YES");
    expect(lines.filter((line) => line.includes("DEFAULT=YES"))).toHaveLength(
      1,
    );

    const variantUris = lines.filter((_line, index) =>
      lines[index - 1]?.startsWith("#EXT-X-STREAM-INF:"),
    );
    expect(variantUris).toHaveLength(1);
    expect(variantUris[0]).toContain("nf_audio=260");
    expect(
      parsed.levels.some((level) => level.url.includes("nf_audio=260")),
    ).toBe(true);

    const uriFor = (lang: string) =>
      audio.find((track) => track.lang === lang)?.url ?? "";
    expect(uriFor("hin")).toContain("nf_audio=257");
    expect(uriFor("tam")).toContain("nf_audio=258");
    expect(uriFor("tel")).toContain("nf_audio=259");
    expect(uriFor("eng")).toContain("nf_audio=260");
  });

  it("returns null without two known languages", () => {
    expect(
      buildInbandAudioMaster(PLAYLIST_URL, [audioTrack(0x104, "eng")]),
    ).toBeNull();
    expect(
      buildInbandAudioMaster(PLAYLIST_URL, [
        audioTrack(0x101, null),
        audioTrack(0x104, "eng"),
      ]),
    ).toBeNull();
  });

  it("rewrites segment URIs without touching the key line", () => {
    const keyLine = '#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.example/key"';
    const rewritten = rewriteMediaPlaylistAudioQuery(
      ["#EXTM3U", keyLine, "#EXTINF:4,", "0.jpg"].join("\n"),
      "https://cdn.example/v/index.m3u8",
      260,
    );
    const lines = rewritten.split(/\r?\n/);
    expect(lines).toContain(keyLine);
    const segment = lines.find(
      (line) => line.length > 0 && !line.startsWith("#"),
    );
    expect(segment?.startsWith("https://")).toBe(true);
    expect(segment).toBe("https://cdn.example/v/0.jpg?nf_audio=260");
  });
});
