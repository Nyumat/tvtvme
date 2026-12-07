import { describe, expect, it } from "vitest";

import { isBaitHlsPlaylist } from "@/lib/scrape/anime/hls-sanity";
import {
  isHevcOnlyHlsPlaylist,
  isPoisonedHlsPlaylistBody,
} from "@/lib/scrape/hls-poison";
import { parseVidzeeStream } from "@/lib/scrape/providers/vidzee";

const mulberry32 = (seed: number) => {
  let state = seed;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

type Rand = () => number;

const pick = <T>(rand: Rand, values: readonly T[]): T => {
  const index = Math.floor(rand() * values.length);
  return values[index] ?? values[0];
};

const token = (rand: Rand, length: number) => {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  let value = "";
  for (let index = 0; index < length; index += 1) {
    value += alphabet[Math.floor(rand() * alphabet.length)] ?? "a";
  }
  return value;
};

const AD_SEGMENT_HOST =
  /(?:^|\.)(?:ibyteimg\.com|tiktokcdn\.com|tiktokv\.com|muscdn\.com)$/i;
const AD_SEGMENT_PATH = /\/origin\/ad-site-i18n\//i;
const IMAGE_SEGMENT =
  /#EXTINF:[^\n]*\n[^\n]*\.(?:png|jpe?g|gif|webp)(?:\?|\s|$)/i;

const playlist = (segment: string, duration = "4.0") =>
  `#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:${duration},\n${segment}\n`;

const segmentLines = (body: string) =>
  body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));

const isVercettiHost = (host: string) =>
  host === "vercetti.org" || host.endsWith(".vercetti.org");

const isBigtitsHost = (host: string) => host.includes("bigtits");

const oracleBodyRejected = (body: string) => {
  if (IMAGE_SEGMENT.test(body) || /ibyteimg\.com/i.test(body)) return true;
  for (const line of segmentLines(body)) {
    if (!/^https?:\/\//i.test(line)) continue;
    let url: URL;
    try {
      url = new URL(line);
    } catch {
      continue;
    }
    const host = url.hostname.toLowerCase();
    if (AD_SEGMENT_HOST.test(host) || AD_SEGMENT_PATH.test(url.pathname)) {
      return true;
    }
  }
  return false;
};

const englishLabel = (language: string) => {
  const trimmed = language.trim().toLowerCase();
  if (!trimmed) return false;
  const head = trimmed.split(/[-_\s]/)[0] ?? "";
  if (head === "en" || head === "eng" || head === "english") return true;
  return /(?:^|[^a-z])english(?:[^a-z]|$)/.test(trimmed);
};

const expectedVidzee = (language: string, rawUrl: string) => {
  if (!englishLabel(language)) {
    return {
      ok: false as const,
      error: "Vidzee stream is not English",
      height: 0,
    };
  }
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return {
      ok: false as const,
      error: "Vidzee stream URL is invalid",
      height: 0,
    };
  }
  if (
    url.protocol !== "https:" ||
    !url.pathname.toLowerCase().endsWith(".m3u8")
  ) {
    return {
      ok: false as const,
      error: "Vidzee stream is not an HLS playlist",
      height: 0,
    };
  }
  const host = url.hostname.toLowerCase();
  if (
    isVercettiHost(host) ||
    isBigtitsHost(host) ||
    /bigtits/i.test(url.pathname)
  ) {
    return {
      ok: false as const,
      error: "Vidzee returned a decoy playlist",
      height: 0,
    };
  }
  const heightMatch = url.pathname.match(/\/(2160|1080|720)\//);
  const height = heightMatch ? Number(heightMatch[1]) : 0;
  if (height < 720) {
    return {
      ok: false as const,
      error: "Vidzee stream is below 720p",
      height: 0,
    };
  }
  return { ok: true as const, error: "", height };
};

const vidzeeShape = (language: string, rawUrl: string) => {
  const parsed = parseVidzeeStream({ language, url: rawUrl });
  if ("error" in parsed) return `error:${parsed.error}`;
  return `ok:${parsed.maxVideoHeight}:${parsed.audioLanguages.join(",")}`;
};

const expectedShape = (language: string, rawUrl: string) => {
  const expected = expectedVidzee(language, rawUrl);
  return expected.ok ? `ok:${expected.height}:en` : `error:${expected.error}`;
};

const SAFE_URL = "https://img1.hscow.com/hls/78164859/720/index.m3u8";
const SAFE_LANG = "English";

const KINDS = [
  "clean-media",
  "clean-media",
  "clean-media",
  "clean-media",
  "clean-media",
  "clean-media",
  "codec-less",
  "codec-less",
  "codec-less",
  "codec-less",
  "codec-less",
  "codec-less",
  "image",
  "image",
  "image",
  "image",
  "image",
  "image",
  "ad-host",
  "ad-host",
  "ad-host",
  "ad-host",
  "ad-host",
  "ad-host",
  "ad-path",
  "ad-path",
  "ad-path",
  "ad-path",
  "hevc",
  "hevc",
  "hevc",
  "hevc",
  "mixed",
  "mixed",
  "vidzee-ok",
  "vidzee-ok",
  "vidzee-ok",
  "vidzee-ok",
  "vidzee-lang",
  "vidzee-lang",
  "vidzee-lang",
  "vidzee-lang",
  "vidzee-height",
  "vidzee-height",
  "vidzee-height",
  "vidzee-vercetti",
  "vidzee-vercetti",
  "vidzee-vercetti",
  "vidzee-bigtits",
  "vidzee-bigtits",
  "vidzee-bigtits",
  "vidzee-bigtits",
] as const;

type Probe = {
  id: string;
  body: string;
  hevcOnly: boolean;
  language: string;
  url: string;
};

const buildProbe = (
  kind: (typeof KINDS)[number],
  slot: number,
  rand: Rand,
): Probe => {
  const id = `${kind}-${slot}`;
  const stamp = token(rand, 6);
  const safe = {
    id,
    hevcOnly: false,
    language: SAFE_LANG,
    url: SAFE_URL,
  };
  if (kind === "clean-media") {
    const ext = pick(rand, ["ts", "m4s", "aac"] as const);
    const host = pick(rand, [
      "cdn.example",
      "img1.hscow.com",
      "media.video.test",
    ] as const);
    const segment =
      slot === 0
        ? `https://${host}/hev1/${stamp}.${ext}`
        : slot % 2 === 0
          ? `segment-${stamp}.${ext}`
          : `https://${host}/hls/${stamp}.${ext}`;
    return { ...safe, body: playlist(segment, (4 + slot).toFixed(1)) };
  }
  if (kind === "codec-less") {
    const variant = `https://cdn.example/hls/${stamp}/variant.m3u8`;
    const bodies = [
      `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=${400000 + slot},RESOLUTION=1280x720\n${variant}\n`,
      `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=128000,CODECS="mp4a.40.2"\naudio.m3u8\n`,
      `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=160000,CODECS="mp4a.40.5,ec-3"\na.m3u8\n`,
      playlist(`chunk-${stamp}.ts`, "5.0"),
      `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360\nhev1.m3u8\n`,
      `#EXTM3U\n#EXTINF:6.0,\nhttps://cdn.example/av01/${stamp}.ts\n`,
    ];
    return { ...safe, body: bodies[slot] ?? playlist(`chunk-${stamp}.ts`) };
  }
  if (kind === "image") {
    const ext = ["png", "jpg", "jpeg", "gif", "webp", "PNG"][slot] ?? "png";
    const query = slot % 2 === 1 ? `?cache=${stamp}` : "";
    const segment =
      slot % 2 === 0
        ? `segment-${stamp}.${ext}${query}`
        : `https://cdn.example/posters/${stamp}.${ext}${query}`;
    return { ...safe, body: playlist(segment) };
  }
  if (kind === "ad-host") {
    const host = [
      "ibyteimg.com",
      "p16-ttam-va.ibyteimg.com",
      "v16.tiktokcdn.com",
      "tiktokv.com",
      "p16-ad.tiktokv.com",
      "sf16.muscdn.com",
    ][slot];
    return {
      ...safe,
      body: playlist(`https://${host}/video/${stamp}.ts`),
    };
  }
  if (kind === "ad-path") {
    const host = pick(rand, ["cdn.example", "img1.hscow.com"] as const);
    return {
      ...safe,
      body: playlist(`https://${host}/origin/ad-site-i18n/${stamp}.ts`),
    };
  }
  if (kind === "hevc") {
    const codec = [
      "hev1.1.6.L90.90",
      "hvc1.1.6.L93.B0",
      "av01.0.05M.08",
      "dvh1.05.01",
    ][slot];
    return {
      ...safe,
      hevcOnly: true,
      body: `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=${500000 + slot},CODECS="${codec},mp4a.40.2"\nv${slot}.m3u8\n`,
    };
  }
  if (kind === "mixed") {
    const pair = [
      ["avc1.42e01e", "hev1.1.6.L90.90"],
      ["vp09.00.10.08", "hvc1.1.6.L93.B0"],
    ][slot] ?? ["avc1.42e01e", "hev1.1.6.L90.90"];
    return {
      ...safe,
      body: `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,CODECS="${pair[0]},mp4a.40.2"\nv0.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=800000,CODECS="${pair[1]},mp4a.40.2"\nv1.m3u8\n`,
    };
  }
  if (kind === "vidzee-ok") {
    const row = [
      ["English", "https://img1.hscow.com/hls/1/720/index.m3u8"],
      ["en", `https://cdn.example/hls/${stamp}/1080/index.m3u8?Expires=1`],
      ["eng", "https://media.video.test/play/2160/index.m3u8"],
      ["English Dub", "https://vercetti.org.example/hls/9/720/index.m3u8"],
    ][slot] ?? ["English", SAFE_URL];
    return {
      ...safe,
      body: playlist("segment-0.ts", "6.0"),
      language: row[0],
      url: row[1],
    };
  }
  if (kind === "vidzee-lang") {
    const language = ["Hindi", "Spanish", "Japanese", "1080p"][slot] ?? "Hindi";
    return {
      ...safe,
      body: playlist("segment-0.ts", "6.0"),
      language,
      url: `https://cdn.example/hls/${stamp}/1080/index.m3u8`,
    };
  }
  if (kind === "vidzee-height") {
    const url = [
      "https://img1.hscow.com/hls/1/480/index.m3u8",
      "https://cdn.example/hls/1/720p/index.m3u8",
      "https://media.video.test/hls/7200/index.m3u8",
    ][slot];
    return {
      ...safe,
      body: playlist("segment-0.ts", "6.0"),
      url: url ?? SAFE_URL,
    };
  }
  if (kind === "vidzee-vercetti") {
    const url = [
      "https://vercetti.org/movie/x/1080/index.m3u8",
      "https://peak.vercetti.org/movie/x/2160/index.m3u8",
      "https://a.b.vercetti.org/hls/1/720/index.m3u8",
    ][slot];
    return {
      ...safe,
      body: playlist("segment-0.ts", "6.0"),
      url: url ?? SAFE_URL,
    };
  }
  const url = [
    "https://bigtits.example/720/index.m3u8",
    "https://cdn.bigtits.example/hls/1/1080/index.m3u8",
    "https://www.BIGTITS.com/play/2160/index.m3u8",
    "https://cdn.example/hls/1/1080/bigtits.m3u8",
  ][slot];
  return {
    ...safe,
    body: playlist("segment-0.ts", "6.0"),
    url: url ?? SAFE_URL,
  };
};

const probes = (() => {
  const rand = mulberry32(0x706f6973);
  const seen = new Map<string, number>();
  return KINDS.map((kind) => {
    const slot = seen.get(kind) ?? 0;
    seen.set(kind, slot + 1);
    return buildProbe(kind, slot, rand);
  });
})();

describe("playlist poison properties", () => {
  it("rejects poisoned m3u8 bodies, keeps codec-less playlists, and filters vidzee", () => {
    expect(probes).toHaveLength(52);
    const failures: string[] = [];
    for (const probe of probes) {
      const rejected =
        isPoisonedHlsPlaylistBody(probe.body) || isBaitHlsPlaylist(probe.body);
      if (rejected !== oracleBodyRejected(probe.body)) {
        failures.push(
          `${probe.id}: body rejected ${rejected} expected ${oracleBodyRejected(probe.body)}`,
        );
      }
      if (!probe.hevcOnly && isHevcOnlyHlsPlaylist(probe.body)) {
        failures.push(`${probe.id}: codec-less playlist treated as HEVC-only`);
      }
      if (probe.hevcOnly && !isHevcOnlyHlsPlaylist(probe.body)) {
        failures.push(`${probe.id}: HEVC-only playlist was kept`);
      }
      const actual = vidzeeShape(probe.language, probe.url);
      const expected = expectedShape(probe.language, probe.url);
      if (actual !== expected) {
        failures.push(`${probe.id}: vidzee ${actual} expected ${expected}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("rejects https://bigtits.example/720/index.m3u8", () => {
    expect(
      parseVidzeeStream({
        language: "English",
        url: "https://bigtits.example/720/index.m3u8",
      }),
    ).toEqual({ error: "Vidzee returned a decoy playlist" });
  });
});
