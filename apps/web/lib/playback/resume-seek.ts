const HAVE_CURRENT_DATA = 2;
const LAND_TOLERANCE_SECONDS = 2;
const SEEK_RETRY_MS = 2_000;
const MAX_SEEK_ATTEMPTS = 3;

/** How long the loading overlay may wait for the resume seek before it must clear. */
export const RESUME_READY_GRACE_MS = 8_000;

export type ResumeSeekState = {
  attempts: number;
  issuedAt: number;
};

export type SeekableMedia = {
  duration: number;
  readyState: number;
  buffered: {
    length: number;
    end: (index: number) => number;
  };
};

export const emptyResumeSeekState = (): ResumeSeekState => ({
  attempts: 0,
  issuedAt: 0,
});

export function isResumeSeekLanded(
  currentTime: number,
  targetSeconds: number,
): boolean {
  if (!Number.isFinite(targetSeconds) || targetSeconds <= 1) {
    return true;
  }
  return (
    Number.isFinite(currentTime) &&
    currentTime + LAND_TOLERANCE_SECONDS >= targetSeconds
  );
}

/**
 * A resume seek issued before the first frame leaves HLS in `seeking` and
 * the loading overlay never clears. Buffer at readyState 1 is metadata only:
 * seeking then moves the picture and freezes the player clock.
 */
export function mediaCanSeekTo(
  media: SeekableMedia,
  targetSeconds: number,
): boolean {
  if (!Number.isFinite(targetSeconds) || targetSeconds <= 1) {
    return false;
  }
  if (!Number.isFinite(media.duration) || media.duration <= 1) {
    return false;
  }

  return media.readyState >= HAVE_CURRENT_DATA;
}

const CLOCK_DRIFT_SECONDS = 1.5;

/** The element is playing ahead of the player clock that drives the UI. */
export function shouldKickPlaybackClock(input: {
  paused: boolean;
  elementTime: number;
  playerTime: number;
}): boolean {
  if (input.paused) {
    return false;
  }
  if (!Number.isFinite(input.elementTime) || input.elementTime <= 1) {
    return false;
  }
  if (!Number.isFinite(input.playerTime)) {
    return true;
  }
  return Math.abs(input.elementTime - input.playerTime) > CLOCK_DRIFT_SECONDS;
}

export function clampResumeTarget(
  targetSeconds: number,
  duration: number,
): number {
  if (!Number.isFinite(duration) || duration <= 0) {
    return targetSeconds;
  }
  return Math.min(targetSeconds, Math.max(0, duration - 0.25));
}

export function shouldHoldResumeOverlay(input: {
  targetSeconds: number;
  currentTime: number;
  elapsedMs: number;
}): boolean {
  if (!Number.isFinite(input.targetSeconds) || input.targetSeconds <= 1) {
    return false;
  }
  if (isResumeSeekLanded(input.currentTime, input.targetSeconds)) {
    return false;
  }
  return input.elapsedMs < RESUME_READY_GRACE_MS;
}

/** Avoid writing the pre-seek startup tick over the saved guest position. */
export function shouldPersistResumeProgress(input: {
  targetSeconds: number;
  currentTime: number;
  elapsedMs: number;
}): boolean {
  if (!Number.isFinite(input.targetSeconds) || input.targetSeconds <= 1) {
    return true;
  }
  if (isResumeSeekLanded(input.currentTime, input.targetSeconds)) {
    return true;
  }
  return input.elapsedMs >= RESUME_READY_GRACE_MS;
}

export function nextResumeSeek(input: {
  targetSeconds: number;
  currentTime: number;
  canSeek: boolean;
  state: ResumeSeekState;
  now: number;
}): { state: ResumeSeekState; seekTo: number | null } {
  if (
    !Number.isFinite(input.targetSeconds) ||
    input.targetSeconds <= 1 ||
    isResumeSeekLanded(input.currentTime, input.targetSeconds)
  ) {
    return { state: input.state, seekTo: null };
  }

  if (!input.canSeek || input.state.attempts >= MAX_SEEK_ATTEMPTS) {
    return { state: input.state, seekTo: null };
  }

  const seekInFlight =
    input.state.issuedAt > 0 &&
    input.now - input.state.issuedAt < SEEK_RETRY_MS;
  if (seekInFlight) {
    return { state: input.state, seekTo: null };
  }

  return {
    state: {
      attempts: input.state.attempts + 1,
      issuedAt: input.now,
    },
    seekTo: input.targetSeconds,
  };
}
