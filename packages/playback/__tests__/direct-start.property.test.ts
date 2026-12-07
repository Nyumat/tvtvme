import { describe, expect, it } from "vitest";

import {
  playbackEngineCandidates,
  selectInitialEngine,
  supportsWebCodecs,
  toDirectStream,
} from "../src/playback";

const TOKENS = [
  "remux",
  "complete.bluray",
  "1080p",
  "2160p",
  "UHD",
  "HDR",
  "x264",
  "x265",
  "hevc",
  "mkv",
  "mp4",
  "Eng",
  "ITA",
  "Original",
] as const;

const HINTS = ["hls-first", "movi-first"] as const;
const EXTENSIONS = ["mp4", "mkv"] as const;

const CASE_COUNT = 80;
const SEED = 0x5eed;

type PlaybackHint = (typeof HINTS)[number];
type Extension = (typeof EXTENSIONS)[number];

type GeneratedCase = {
  id: number;
  name: string;
  playbackHint: PlaybackHint;
  extension: Extension;
};

type GlobalWithDecoder = typeof globalThis & {
  VideoDecoder?: new (...args: never[]) => unknown;
};

const REMUX_NAME = /remux|complete\.bluray/i;
const UHD_NAME = /(?:^|[^a-z0-9])(?:2160p|4k|uhd)(?:[^a-z0-9]|$)/i;
const HDR_NAME =
  /(?:^|[^a-z0-9])(?:hdr(?:10\+?|10plus)?|dv|dovi|dolby[\s._-]*vision)(?:[^a-z0-9]|$)/i;
const HEVC_NAME = /(?:^|[^a-z0-9])(?:hevc|x265|h\.?265|av1)(?:[^a-z0-9]|$)/i;

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickIndex(rng: () => number, length: number): number {
  return Math.floor(rng() * length);
}

function isLightReleaseName(name: string): boolean {
  if (REMUX_NAME.test(name)) {
    return false;
  }
  if (UHD_NAME.test(name) && (HDR_NAME.test(name) || HEVC_NAME.test(name))) {
    return false;
  }
  return true;
}

function generateCases(count: number, seed: number): GeneratedCase[] {
  const rng = mulberry32(seed);
  const cases: GeneratedCase[] = [];
  for (let id = 0; id < count; id += 1) {
    const pool = [...TOKENS];
    const tokenCount = 1 + pickIndex(rng, 5);
    const chosen: string[] = [];
    for (let n = 0; n < tokenCount && pool.length > 0; n += 1) {
      const index = pickIndex(rng, pool.length);
      const token = pool.splice(index, 1)[0];
      if (token) {
        chosen.push(token);
      }
    }
    const extension = EXTENSIONS[pickIndex(rng, EXTENSIONS.length)] ?? "mkv";
    const playbackHint = HINTS[pickIndex(rng, HINTS.length)] ?? "hls-first";
    cases.push({
      id,
      name: `${chosen.join(".")}.${extension}`,
      playbackHint,
      extension,
    });
  }
  return cases;
}

const CASES = generateCases(CASE_COUNT, SEED);

function streamFor(entry: GeneratedCase) {
  return toDirectStream({
    url: `/api/direct/media?u=${encodeURIComponent(entry.name)}`,
    fallbackUrl: "/api/direct/transcode/playlist?u=x",
    playback: "extended",
    browserPlayable: false,
    name: entry.name,
    fileName: entry.name,
    size: 1_500_000_000,
    playbackHint: entry.playbackHint,
  });
}

function installVideoDecoder(): () => void {
  const target = globalThis as GlobalWithDecoder;
  const previous = target.VideoDecoder;
  target.VideoDecoder = class VideoDecoder {};
  return () => {
    if (previous === undefined) {
      delete target.VideoDecoder;
    } else {
      target.VideoDecoder = previous;
    }
  };
}

describe("direct start properties", () => {
  it("holds for 80 seeded release names", () => {
    const restore = installVideoDecoder();
    try {
      expect(supportsWebCodecs()).toBe(true);
      expect(CASES).toHaveLength(CASE_COUNT);
      expect(CASES.some((entry) => REMUX_NAME.test(entry.name))).toBe(true);
      expect(
        CASES.some(
          (entry) =>
            entry.extension === "mkv" &&
            entry.playbackHint === "hls-first" &&
            isLightReleaseName(entry.name),
        ),
      ).toBe(true);

      for (const entry of CASES) {
        const stream = streamFor(entry);
        const initial = selectInitialEngine(stream);
        const candidates = playbackEngineCandidates(stream);
        const label = JSON.stringify({ ...entry, initial, candidates });

        if (REMUX_NAME.test(entry.name)) {
          expect(initial, label).not.toBe("movi");
          expect(candidates, label).not.toContain("movi");
        }

        if (
          entry.extension === "mkv" &&
          entry.playbackHint === "hls-first" &&
          isLightReleaseName(entry.name)
        ) {
          expect(initial, label).toBe("movi");
          expect(candidates[0], label).toBe("movi");
        }
      }
    } finally {
      restore();
    }
  });
});
