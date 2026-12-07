import { describe, expect, it } from "vitest";

import { followBestDirectStreamIndex } from "@/lib/direct/follow-best-stream";
import {
  hasVideoPlaybackData,
  isDirectStartupReady,
  requestVideoPlay,
} from "@/lib/playback/media-ready";

const CASE_COUNT = 40;

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(random: () => number, values: readonly T[]): T {
  return values[Math.floor(random() * values.length)] as T;
}

function nextInt(random: () => number, min: number, max: number) {
  return min + Math.floor(random() * (max - min + 1));
}

type PlayMode = "resolve" | "reject" | "throw" | "bare";

function playFor(mode: PlayMode, index: number) {
  if (mode === "throw") {
    return () => {
      throw index % 8 === 0 ? "play-failed" : new Error("play-failed");
    };
  }
  if (mode === "reject") {
    return () =>
      Promise.reject(
        index % 8 === 4 ? "play-rejected" : new Error("play-rejected"),
      );
  }
  if (mode === "bare") {
    return () => undefined;
  }
  return () => Promise.resolve();
}

const READY_STATES = [0, 1, 2, 3, 4] as const;
const DIMENSIONS = [-1, 0, 1, 320, 1280] as const;
const PLAY_MODES: readonly PlayMode[] = ["throw", "reject", "bare", "resolve"];
const LANGUAGES = ["en", "es", "ja", "fr", "de", "pt"] as const;
const STREAM = "https://cdn.example/stream.m3u8";

function videoOf(
  readyState: number,
  videoWidth: number,
  videoHeight: number,
  currentSrc: string,
) {
  return {
    readyState,
    videoWidth,
    videoHeight,
    currentSrc,
  } as HTMLVideoElement;
}

describe("startup gate", () => {
  it("matches the seeded playback oracle", async () => {
    const random = mulberry32(0x51a770a7);
    let sawColdSrc = false;
    let sawDecoded = false;
    let sawPublishedCold = false;
    let sawUnsettled = false;
    let sawKept = false;
    let sawIneligible = false;

    for (let index = 0; index < CASE_COUNT; index += 1) {
      const kind = index % 8;
      let published = false;
      let video: HTMLVideoElement | null = null;

      if (kind === 0) {
        video = null;
      } else if (kind === 1) {
        published = true;
        video = null;
      } else if (kind === 2) {
        video = videoOf(
          0,
          pick(random, [1, 640, 1920]),
          pick(random, [1, 360, 1080]),
          STREAM,
        );
      } else if (kind === 3) {
        video = videoOf(
          1,
          pick(random, [1, 640]),
          pick(random, [1, 360]),
          pick(random, ["", STREAM]),
        );
      } else if (kind === 4) {
        const dropWidth = random() < 0.5;
        video = videoOf(
          pick(random, [2, 3, 4]),
          dropWidth ? 0 : pick(random, [1, 1280]),
          dropWidth ? pick(random, [1, 720]) : 0,
          STREAM,
        );
      } else if (kind === 5) {
        video = videoOf(
          pick(random, [2, 3, 4]),
          pick(random, [1, 1280, 1920]),
          pick(random, [1, 720, 1080]),
          index % 16 === 5 ? "" : STREAM,
        );
      } else if (kind === 6) {
        published = true;
        video = videoOf(0, 0, 0, STREAM);
      } else {
        published = random() < 0.5;
        if (random() >= 0.2) {
          video = videoOf(
            pick(random, [-1, ...READY_STATES]),
            pick(random, DIMENSIONS),
            pick(random, DIMENSIONS),
            pick(random, ["", STREAM]),
          );
        }
      }

      const decoded =
        video != null &&
        video.readyState >= 2 &&
        video.videoWidth > 0 &&
        video.videoHeight > 0;
      expect(hasVideoPlaybackData(video)).toBe(decoded);
      expect(isDirectStartupReady(published, video)).toBe(published || decoded);
      if (
        video != null &&
        !published &&
        video.readyState === 0 &&
        video.currentSrc.length > 0
      ) {
        sawColdSrc = true;
        expect(isDirectStartupReady(false, video)).toBe(false);
      }
      if (!published && decoded) {
        sawDecoded = true;
      }
      if (published && !decoded) {
        sawPublishedCold = true;
      }

      const mode = PLAY_MODES[index % PLAY_MODES.length] ?? "resolve";
      const player = {
        play: playFor(mode, index),
      } as unknown as HTMLVideoElement;
      await expect(requestVideoPlay(player)).resolves.toBeUndefined();

      const eligible = Array.from(
        { length: nextInt(random, 1, 4) },
        (_, slot) => `${pick(random, LANGUAGES)}-${index}-${slot}`,
      );
      const settled = index % 2 === 1;
      let currentIdentity: string | null = null;
      let bestIndex = 0;

      if (settled && index % 4 === 1) {
        const at = nextInt(random, 0, eligible.length - 1);
        currentIdentity = eligible[at] ?? null;
        bestIndex = at + 1 + nextInt(random, 0, 2);
        sawKept = true;
      } else if (settled) {
        currentIdentity = index % 8 === 3 ? null : `gone-${index}`;
        bestIndex = nextInt(random, -1, 5);
        sawIneligible = true;
      } else {
        const linked = random() < 0.5;
        currentIdentity = linked
          ? (eligible[nextInt(random, 0, eligible.length - 1)] ?? null)
          : random() < 0.5
            ? null
            : `other-${index}`;
        bestIndex =
          currentIdentity != null && eligible.includes(currentIdentity)
            ? eligible.length + nextInt(random, 0, 2)
            : nextInt(random, -2, 5);
        sawUnsettled = true;
      }

      const result = followBestDirectStreamIndex({
        settled,
        bestIndex,
        currentIdentity,
        eligibleIdentities: eligible,
      });

      if (!settled || currentIdentity == null) {
        expect(result).toBe(bestIndex);
        if (
          !settled &&
          currentIdentity != null &&
          eligible.includes(currentIdentity)
        ) {
          expect(result).not.toBe(eligible.indexOf(currentIdentity));
        }
      } else {
        const playing = eligible.indexOf(currentIdentity);
        expect(result).toBe(playing >= 0 ? playing : bestIndex);
        if (playing >= 0) {
          expect(eligible[result]).toBe(currentIdentity);
          expect(result).not.toBe(bestIndex);
        }
      }
    }

    expect(sawColdSrc).toBe(true);
    expect(sawDecoded).toBe(true);
    expect(sawPublishedCold).toBe(true);
    expect(sawUnsettled).toBe(true);
    expect(sawKept).toBe(true);
    expect(sawIneligible).toBe(true);
  });
});
