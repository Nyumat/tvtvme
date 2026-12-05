"use client";

import { useCallback, useEffect, useRef } from "react";

import {
  clampResumeTarget,
  emptyResumeSeekState,
  isResumeSeekLanded,
  mediaCanSeekTo,
  nextResumeSeek,
  RESUME_READY_GRACE_MS,
  shouldHoldResumeOverlay,
  shouldKickPlaybackClock,
  shouldPersistResumeProgress,
  type SeekableMedia,
} from "@/lib/playback/resume-seek";

const closerToTarget = (
  target: number,
  reported: number,
  elementTime: number,
): number => {
  if (!Number.isFinite(target) || target <= 1) {
    return Number.isFinite(reported) ? reported : elementTime;
  }
  const reportedDistance = Number.isFinite(reported)
    ? Math.abs(reported - target)
    : Number.POSITIVE_INFINITY;
  const elementDistance = Number.isFinite(elementTime)
    ? Math.abs(elementTime - target)
    : Number.POSITIVE_INFINITY;
  return elementDistance < reportedDistance ? elementTime : reported;
};

export type ResumeMedia = SeekableMedia & {
  currentTime: number;
  paused?: boolean;
};

export type ResumeSyncResult = {
  hold: boolean;
  persist: boolean;
  /** Reading closest to the saved time. Prefer this over a stale player clock. */
  time: number;
};

/**
 * Start the stream at 0, then seek once a frame exists.
 * Seeking before that leaves HLS stuck and the loading overlay up forever.
 */
export function useResumePlayback(options: {
  targetSeconds: number;
  resetKey: string;
  getMedia: () => ResumeMedia | null;
  /**
   * Seek through the player, not only the raw video element.
   * The element can sit on the saved time while the clock and progress bar stay at 0.
   */
  seekTo?: (seconds: number) => void;
  onHoldReleased?: () => void;
}) {
  const targetRef = useRef(options.targetSeconds);
  const getMediaRef = useRef(options.getMedia);
  getMediaRef.current = options.getMedia;
  const seekToRef = useRef(options.seekTo);
  seekToRef.current = options.seekTo;
  const onHoldReleasedRef = useRef(options.onHoldReleased);
  onHoldReleasedRef.current = options.onHoldReleased;

  const seekStateRef = useRef(emptyResumeSeekState());
  const startedAtRef = useRef(0);
  const holdRef = useRef(
    Number.isFinite(options.targetSeconds) && options.targetSeconds > 1,
  );
  const resetKeyRef = useRef(options.resetKey);
  const playbackStartedRef = useRef(false);
  const resumeFinishedRef = useRef(false);
  const previousTimeRef = useRef(0);

  useEffect(() => {
    const changedSource = resetKeyRef.current !== options.resetKey;
    if (changedSource) {
      resetKeyRef.current = options.resetKey;
      playbackStartedRef.current = false;
      resumeFinishedRef.current = false;
      previousTimeRef.current = 0;
    }
    const media = getMediaRef.current();
    const alreadyPlaying =
      media != null &&
      media.readyState >= 2 &&
      media.paused === false &&
      media.currentTime > 0;
    if (!changedSource && alreadyPlaying) playbackStartedRef.current = true;
    // Hydration may finish while a stream is starting. Once it has played,
    // keep the accepted target even across pause/rewind and later ledger writes.
    if (!changedSource && (playbackStartedRef.current || alreadyPlaying))
      return;
    const target = options.targetSeconds;
    targetRef.current = target;
    seekStateRef.current = emptyResumeSeekState();
    resumeFinishedRef.current = false;
    const holding = Number.isFinite(target) && target > 1;
    holdRef.current = holding;
    startedAtRef.current = holding ? Date.now() : 0;
    if (!holding) {
      return undefined;
    }

    const timer = window.setTimeout(() => {
      holdRef.current = false;
      // Expiring the seek hold must not advertise an uninitialized stream
      // as ready. Its next media event will publish readiness once data exists.
      if ((getMediaRef.current()?.readyState ?? 0) >= 2) {
        onHoldReleasedRef.current?.();
      }
    }, RESUME_READY_GRACE_MS);

    return () => window.clearTimeout(timer);
  }, [options.resetKey, options.targetSeconds]);

  const sync = useCallback((currentTime?: number): ResumeSyncResult => {
    const target = targetRef.current;
    const media = getMediaRef.current();
    const elementTime =
      media && Number.isFinite(media.currentTime) ? media.currentTime : 0;
    const clockTime =
      typeof currentTime === "number" && Number.isFinite(currentTime)
        ? currentTime
        : elementTime;
    if (
      media &&
      media.readyState >= 2 &&
      elementTime > 0 &&
      (media.paused === false ||
        (media.paused == null && elementTime > previousTimeRef.current))
    ) {
      playbackStartedRef.current = true;
    }
    previousTimeRef.current = elementTime;
    if (resumeFinishedRef.current) {
      holdRef.current = false;
      return { hold: false, persist: true, time: clockTime };
    }
    // The video can already be on the saved time while the player clock and
    // progress bar are still at 0. Keep seeking until the clock catches up.
    const seekTime = seekToRef.current ? clockTime : elementTime;
    const time = closerToTarget(target, clockTime, elementTime);
    const now = Date.now();
    const elapsed = startedAtRef.current > 0 ? now - startedAtRef.current : 0;

    if (media) {
      const decision = nextResumeSeek({
        targetSeconds: target,
        currentTime: seekTime,
        canSeek: mediaCanSeekTo(media, target),
        state: seekStateRef.current,
        now,
      });
      seekStateRef.current = decision.state;
      if (decision.seekTo != null) {
        const clamped = clampResumeTarget(decision.seekTo, media.duration);
        const seek = seekToRef.current;
        try {
          if (seek) {
            seek(clamped);
          } else {
            media.currentTime = clamped;
          }
        } catch {
          // The element rejects seeks while the source is still attaching.
        }
      }
    }

    const hold = shouldHoldResumeOverlay({
      targetSeconds: target,
      currentTime: time,
      elapsedMs: elapsed,
    });
    holdRef.current = hold;
    if (
      playbackStartedRef.current &&
      !hold &&
      (isResumeSeekLanded(seekTime, target) || elapsed >= RESUME_READY_GRACE_MS)
    ) {
      resumeFinishedRef.current = true;
    }
    return {
      hold,
      persist: shouldPersistResumeProgress({
        targetSeconds: target,
        currentTime: time,
        elapsedMs: elapsed,
      }),
      time,
    };
  }, []);

  return { holdRef, sync };
}

const RESUME_CLOCK_WATCH_MS = 20_000;
const RESUME_CLOCK_POLL_MS = 500;

/**
 * Vidstack paints the clock and slider from its own store. A seek on the raw
 * video element can stop the store's animation frame while the element plays
 * on. Dispatching `playing` starts that clock again.
 */
export function useVidstackResumeClock(
  active: boolean,
  resetKey: string,
  getPlayer: () => { currentTime: number } | null,
  getVideo: () => HTMLVideoElement | null,
) {
  const getPlayerRef = useRef(getPlayer);
  getPlayerRef.current = getPlayer;
  const getVideoRef = useRef(getVideo);
  getVideoRef.current = getVideo;

  useEffect(() => {
    if (!active) {
      return undefined;
    }
    const started = Date.now();
    const id = window.setInterval(() => {
      if (Date.now() - started > RESUME_CLOCK_WATCH_MS) {
        window.clearInterval(id);
        return;
      }
      const player = getPlayerRef.current();
      const video = getVideoRef.current();
      if (!player || !video) {
        return;
      }
      if (
        !shouldKickPlaybackClock({
          paused: video.paused,
          elementTime: video.currentTime,
          playerTime: player.currentTime,
        })
      ) {
        return;
      }
      video.dispatchEvent(new Event("playing"));
    }, RESUME_CLOCK_POLL_MS);
    return () => window.clearInterval(id);
  }, [active, resetKey]);
}
