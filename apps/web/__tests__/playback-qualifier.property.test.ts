import { describe, expect, it } from "vitest";

import {
  getPayloadMaxQualityHeight,
  payloadQualityIsCompetitive,
} from "@/lib/playback/playback-preferences";
import {
  payloadQualifiesForPlayback,
  scrapeAudioMatch,
} from "@/lib/playback/provider-lookup";
import type { ScrapePlaybackPayload } from "@/lib/playback/to-playable-manifest";
import { spokenLanguageCode } from "@/lib/scrape/spoken-audio";

const HEIGHTS = [0, 480, 683, 684, 720, 1080] as const;
const TAGS = [
  "en",
  "eng",
  "english",
  "hi",
  "hin",
  "hindi",
  "ja",
  "jpn",
  "fr",
  "es",
  "original",
  "auto",
  "1080p",
  "",
] as const;
const PREFERRED = ["en", "hi", "ja", "fr", "es"] as const;
const CASES = 80;
const SEED = 0x720f11;
const HEIGHT_FLOOR = 720 * 0.95;

const mulberry32 = (seed: number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const pick = <T>(rand: () => number, values: readonly T[]): T => {
  const value = values[Math.floor(rand() * values.length)];
  if (value === undefined) {
    throw new Error("unreachable");
  }
  return value;
};

const audioOracle = (
  tags: readonly (string | undefined)[],
  preferred: string,
): "matched" | "unknown" | "different" => {
  const codes = tags
    .map((tag) => spokenLanguageCode(tag))
    .filter((code): code is string => code !== null);
  if (codes.includes(preferred)) return "matched";
  if (codes.length === 0) return "unknown";
  return "different";
};

describe("playback qualifier", () => {
  it("keeps the playable height on the 720 floor and names spoken audio", () => {
    const rand = mulberry32(SEED);
    const failures: string[] = [];

    for (let index = 0; index < CASES; index += 1) {
      const height = HEIGHTS[index % HEIGHTS.length] ?? 0;
      const sibling = Math.floor(index / HEIGHTS.length) % 2 === 0;
      const playUrl =
        height > 0
          ? `https://cdn.example/play/${height}p/index.m3u8`
          : "https://cdn.example/play/master.m3u8";
      const qualities = [
        {
          label: height > 0 ? `${height}p` : "auto",
          url: playUrl,
        },
      ];
      if (sibling) {
        qualities.push({
          label: "alt",
          url: "https://cdn.example/sibling/720p/index.m3u8",
        });
      }

      const fixedAudio = index === 0;
      const defaultAudioLang = fixedAudio ? "original" : pick(rand, TAGS);
      const audioLanguages = fixedAudio
        ? ["hi"]
        : Array.from({ length: Math.floor(rand() * 3) }, () =>
            pick(rand, TAGS),
          );
      const versionTag =
        fixedAudio || rand() >= 0.5 ? undefined : pick(rand, TAGS);
      const preferred = fixedAudio ? "en" : pick(rand, PREFERRED);
      const payload: ScrapePlaybackPayload = {
        providerId: "probe",
        providerName: "Probe",
        streamKind: "hls",
        playUrl,
        maxVideoHeight: height,
        qualities,
        defaultAudioLang,
        audioLanguages,
        ...(versionTag
          ? {
              audioVersions: [
                {
                  lang: versionTag,
                  label: versionTag || "audio",
                  url: playUrl,
                },
              ],
            }
          : {}),
      };
      const competitive = height >= HEIGHT_FLOOR;
      const reported = getPayloadMaxQualityHeight(payload);
      if (payloadQualityIsCompetitive(payload, "720p") !== competitive) {
        failures.push(
          [
            index,
            "competitive",
            `height=${height}`,
            `sibling=${sibling}`,
            `reported=${reported}`,
            `expected=${competitive}`,
          ].join(" "),
        );
      }
      if (!sibling && reported !== height) {
        failures.push(
          [index, "maxHeight", `height=${height}`, `reported=${reported}`].join(
            " ",
          ),
        );
      }
      if (sibling && height < HEIGHT_FLOOR && reported >= HEIGHT_FLOOR) {
        failures.push(
          [
            index,
            "sibling /720p/ raised play url",
            `height=${height}`,
            `reported=${reported}`,
          ].join(" "),
        );
      }
      if (payloadQualifiesForPlayback(payload, {}) !== competitive) {
        failures.push(
          [
            index,
            "qualifier",
            `height=${height}`,
            `sibling=${sibling}`,
            `expected=${competitive}`,
          ].join(" "),
        );
      }

      const expected = audioOracle(
        [
          defaultAudioLang,
          ...audioLanguages,
          ...(payload.audioVersions ?? []).map((version) => version.lang),
        ],
        preferred,
      );
      const actual = scrapeAudioMatch(payload, preferred);
      if (actual !== expected) {
        failures.push(
          [
            index,
            "audio",
            `default=${defaultAudioLang}`,
            `langs=${audioLanguages.join("|")}`,
            `version=${versionTag ?? ""}`,
            `preferred=${preferred}`,
            `expected=${expected}`,
            `actual=${actual}`,
          ].join(" "),
        );
      }
    }

    expect(failures).toEqual([]);
  });
});
