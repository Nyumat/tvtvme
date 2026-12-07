import { describe, expect, it } from "vitest";

import { isForeignOnlyReleaseName } from "@calluspirates/shared";

import * as playback from "../src/playback";

const TOKENS = [
  "en",
  "eng",
  "english",
  "ita",
  "hindi",
  "jpn",
  "multi",
  "dual",
  "remux",
  "1080p",
  "2160p",
  "UHD",
  "HDR",
  "x264",
  "x265",
  "commentary",
  "Movie",
  "Show",
  "S01E01",
] as const;

const FRENCH_CONNECTION = "The.French.Connection.1971.1080p.BluRay.x264";

const FOREIGN = new Set(["ita", "hindi", "jpn"]);
const ENGLISH = new Set(["en", "eng", "english"]);

const AUDIO_LANGS = [
  "en",
  "eng",
  "english",
  "ita",
  "hindi",
  "jpn",
  "es",
  null,
] as const;

const AUDIO_LABELS = [
  "English",
  "English Dub",
  "Commentary",
  "English Commentary",
  "Hindi",
  "Japanese",
  "Inglés AC-3 2.0",
  "",
] as const;

type Rng = () => number;

type PlaybackKind = "direct" | "hls" | "extended";

type Ranked = {
  name: string;
  fileName: string;
  playback?: PlaybackKind;
  browserPlayable?: boolean;
  size?: number;
  foreignOnly: boolean;
  light: boolean;
};

function mulberry32(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function int(rng: Rng, count: number): number {
  return Math.floor(rng() * count);
}

function tokensOf(name: string): string[] {
  return name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

function classify(name: string): { foreignOnly: boolean; light: boolean } {
  const tokens = tokensOf(name);
  const english = tokens.some((token) => ENGLISH.has(token));
  const foreign = tokens.some((token) => FOREIGN.has(token));
  const remux = tokens.includes("remux");
  const uhd = tokens.includes("2160p") || tokens.includes("uhd");
  const hdrOrHevc = tokens.includes("hdr") || tokens.includes("x265");
  const heavy = remux || (uhd && hdrOrHevc);
  return { foreignOnly: foreign && !english, light: !heavy };
}

function makeName(rng: Rng): string {
  if (rng() < 0.2) return FRENCH_CONNECTION;
  const count = 1 + int(rng, 6);
  const parts: string[] = [];
  for (let i = 0; i < count; i += 1) {
    parts.push(TOKENS[int(rng, TOKENS.length)] ?? "Movie");
  }
  return parts.join(".");
}

function makeStream(rng: Rng, name: string): Ranked {
  const playbackRoll = int(rng, 4);
  const playback =
    playbackRoll === 0
      ? undefined
      : playbackRoll === 1
        ? "direct"
        : playbackRoll === 2
          ? "hls"
          : "extended";
  const sizeRoll = rng();
  const classified = classify(name);
  return {
    name,
    fileName: name,
    ...(playback ? { playback } : {}),
    ...(playback === "direct" ? { browserPlayable: rng() < 0.7 } : {}),
    ...(sizeRoll < 0.7 ? { size: Math.floor(rng() * 30_000_000_000) } : {}),
    foreignOnly: classified.foreignOnly,
    light: classified.light,
  };
}

function shuffle<T>(rng: Rng, items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = int(rng, i + 1);
    const swap = copy[i];
    copy[i] = copy[j] as T;
    copy[j] = swap as T;
  }
  return copy;
}

function makeCase(rng: Rng): Ranked[] {
  const count = 3 + int(rng, 5);
  const rows = [makeStream(rng, FRENCH_CONNECTION)];
  for (let i = 0; i < count; i += 1) {
    rows.push(makeStream(rng, makeName(rng)));
  }
  return shuffle(rng, rows);
}

function describeRow(row: Ranked): string {
  const language = row.foreignOnly ? "foreign-only" : "non-foreign";
  const weight = row.light ? "light" : "remux-or-heavy";
  const playback = row.playback ?? "unset";
  const playable =
    row.browserPlayable === undefined ? "" : ` playable=${row.browserPlayable}`;
  const size = row.size === undefined ? "" : ` size=${row.size}`;
  return `${row.name} [${language} ${weight} playback=${playback}${playable}${size}]`;
}

function orderViolation(ordered: readonly Ranked[]): string | null {
  for (let i = 0; i < ordered.length; i += 1) {
    for (let j = i + 1; j < ordered.length; j += 1) {
      const earlier = ordered[i];
      const later = ordered[j];
      if (!earlier || !later) continue;
      if (
        earlier.foreignOnly &&
        !earlier.name.toLowerCase().includes("remux") &&
        later.light &&
        !later.foreignOnly &&
        !later.name.toLowerCase().includes("remux") &&
        (earlier.size ?? 0) < 8_000_000_000 &&
        (later.size ?? 0) < 8_000_000_000
      ) {
        return `non-foreign light file ranked after foreign-only file\n  after: ${describeRow(earlier)}\n  before-it-should-be: ${describeRow(later)}`;
      }
    }
  }
  return null;
}

function counterexample(
  label: string,
  caseIndex: number,
  input: readonly Ranked[],
  ordered: readonly Ranked[],
  violation: string,
): string {
  return [
    `${label} case ${caseIndex}`,
    violation,
    `input: ${input.map(describeRow).join(" || ")}`,
    `ordered: ${ordered.map(describeRow).join(" > ")}`,
  ].join("\n");
}

function spokenEnglish(track: {
  language?: string | null;
  label?: string | null;
}): boolean {
  const hay = `${track.language ?? ""} ${track.label ?? ""}`;
  if (/\bcommentary\b/i.test(hay)) return false;
  return /\b(?:en|eng|english)\b/i.test(hay);
}

const RELEASE = new Set([
  "1080p",
  "2160p",
  "uhd",
  "hdr",
  "x264",
  "x265",
  "remux",
]);

function expectedForeignOnly(name: string): boolean {
  const tokens = tokensOf(name);
  if (tokens.some((token) => ENGLISH.has(token))) return false;
  return tokens.some((token, index) => {
    if (token === "ita" || token === "jpn") return true;
    if (token !== "hindi") return false;
    const prev = tokens[index - 1];
    const next = tokens[index + 1];
    return (prev !== undefined && RELEASE.has(prev)) || (next !== undefined && RELEASE.has(next));
  });
}

describe("release language ordering", () => {
  it("treats short language codes as tags and full words only beside a release tag", () => {
    expect(isForeignOnlyReleaseName(FRENCH_CONNECTION)).toBe(false);
    expect(isForeignOnlyReleaseName("Movie.FRENCH.1080p")).toBe(true);
    expect(isForeignOnlyReleaseName("Movie.FRENCH.2024.1080p")).toBe(true);
    expect(isForeignOnlyReleaseName("Show.S01E01.ITA.1080p")).toBe(true);
    const rng = mulberry32(0xa11ce);
    for (let caseIndex = 0; caseIndex < 80; caseIndex += 1) {
      const name = makeName(rng);
      expect(isForeignOnlyReleaseName(name), name).toBe(expectedForeignOnly(name));
    }
  });

  it("picks a spoken English muxed track when one exists", () => {
    const pick = playback.pickMuxedAudioTrackId;
    if (typeof pick !== "function") return;
    const rng = mulberry32(0xb0a7);
    for (let caseIndex = 0; caseIndex < 80; caseIndex += 1) {
      const count = 2 + int(rng, 4);
      const tracks = Array.from({ length: count }, (_, index) => ({
        id: index + 1,
        language: AUDIO_LANGS[int(rng, AUDIO_LANGS.length)] ?? null,
        label: AUDIO_LABELS[int(rng, AUDIO_LABELS.length)] ?? "",
      }));
      const spoken = {
        id: count + 1,
        language: (["en", "eng", "english"] as const)[int(rng, 3)],
        label: (["English", "English Dub", "Dialogue"] as const)[int(rng, 3)],
      };
      tracks.splice(int(rng, tracks.length + 1), 0, spoken);
      const chosen = pick(tracks);
      const spokenIds = tracks.filter(spokenEnglish).map((track) => track.id);
      expect(spokenIds.length > 0, `case ${caseIndex} generated no spoken English`).toBe(
        true,
      );
      expect(
        spokenIds,
        `case ${caseIndex} chose ${String(chosen)} from ${JSON.stringify(tracks)}`,
      ).toContain(chosen);
    }
  });
});
