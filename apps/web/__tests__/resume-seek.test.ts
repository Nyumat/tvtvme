import { describe, expect, it } from "vitest";

import {
  emptyResumeSeekState,
  isResumeSeekLanded,
  mediaCanSeekTo,
  nextResumeSeek,
  RESUME_READY_GRACE_MS,
  shouldHoldResumeOverlay,
  shouldKickPlaybackClock,
  shouldPersistResumeProgress,
} from "@/lib/playback/resume-seek";

const emptyRanges = { length: 0, end: () => 0 };

describe("guest resume seek", () => {
  it("does not seek until the stream has a frame", () => {
    expect(
      mediaCanSeekTo(
        { duration: 7200, readyState: 1, buffered: emptyRanges },
        1200,
      ),
    ).toBe(false);
    expect(
      mediaCanSeekTo(
        { duration: 7200, readyState: 2, buffered: emptyRanges },
        1200,
      ),
    ).toBe(true);
    expect(
      mediaCanSeekTo(
        {
          duration: 7200,
          readyState: 1,
          buffered: { length: 1, end: () => 30 },
        },
        1200,
      ),
    ).toBe(false);
  });

  it("restarts the player clock when the element runs ahead of it", () => {
    expect(
      shouldKickPlaybackClock({
        paused: false,
        elementTime: 2433,
        playerTime: 2427,
      }),
    ).toBe(true);
    expect(
      shouldKickPlaybackClock({
        paused: false,
        elementTime: 2430.4,
        playerTime: 2430,
      }),
    ).toBe(false);
    expect(
      shouldKickPlaybackClock({
        paused: true,
        elementTime: 2433,
        playerTime: 0,
      }),
    ).toBe(false);
  });

  it("holds the loading overlay until the saved place is reached", () => {
    expect(
      shouldHoldResumeOverlay({
        targetSeconds: 1200,
        currentTime: 0.4,
        elapsedMs: 1_000,
      }),
    ).toBe(true);
    expect(
      shouldHoldResumeOverlay({
        targetSeconds: 1200,
        currentTime: 1199,
        elapsedMs: 1_000,
      }),
    ).toBe(false);
    expect(isResumeSeekLanded(1199, 1200)).toBe(true);
  });

  it("clears the overlay if the seek never lands", () => {
    expect(
      shouldHoldResumeOverlay({
        targetSeconds: 1200,
        currentTime: 1,
        elapsedMs: RESUME_READY_GRACE_MS,
      }),
    ).toBe(false);
  });

  it("does not overwrite the saved position with the startup tick", () => {
    expect(
      shouldPersistResumeProgress({
        targetSeconds: 1200,
        currentTime: 3,
        elapsedMs: 1_000,
      }),
    ).toBe(false);
    expect(
      shouldPersistResumeProgress({
        targetSeconds: 1200,
        currentTime: 1200,
        elapsedMs: 1_000,
      }),
    ).toBe(true);
  });

  it("seeks once the media can move, and does not restack seeks", () => {
    const first = nextResumeSeek({
      targetSeconds: 1200,
      currentTime: 0,
      canSeek: true,
      state: emptyResumeSeekState(),
      now: 1_000,
    });
    expect(first.seekTo).toBe(1200);
    expect(first.state.attempts).toBe(1);

    const stacked = nextResumeSeek({
      targetSeconds: 1200,
      currentTime: 0.2,
      canSeek: true,
      state: first.state,
      now: 1_200,
    });
    expect(stacked.seekTo).toBeNull();
    expect(stacked.state.attempts).toBe(1);
  });

  it("does not seek before a frame exists", () => {
    expect(
      nextResumeSeek({
        targetSeconds: 1200,
        currentTime: 0,
        canSeek: false,
        state: emptyResumeSeekState(),
        now: 1_000,
      }).seekTo,
    ).toBeNull();
  });
});
