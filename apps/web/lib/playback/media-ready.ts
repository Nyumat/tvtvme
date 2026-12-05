export type MediaReadyCallback = () => void;

/** A play request clears `paused` before buffering/decoding has completed. */
export function hasVideoPlaybackData(video: HTMLVideoElement | null): boolean {
  return Boolean(
    video &&
      video.readyState >= 2 &&
      video.videoWidth > 0 &&
      video.videoHeight > 0,
  );
}

/**
 * A URL on the element is not playback. Direct transcodes sit at readyState 0
 * while the server warms, and treating that attachment as ready cancels the
 * startup timeout.
 */
export function isDirectStartupReady(
  publishedReady: boolean,
  video: HTMLVideoElement | null,
): boolean {
  return publishedReady || hasVideoPlaybackData(video);
}

/** jsdom and a detached element throw from play() instead of returning a promise. */
export function requestVideoPlay(video: HTMLVideoElement): Promise<void> {
  try {
    return Promise.resolve(video.play()).then(
      () => undefined,
      () => undefined,
    );
  } catch {
    return Promise.resolve();
  }
}

export function createMediaReadyHandler(
  onMediaReady: MediaReadyCallback | undefined,
  settledRef: { current: boolean },
): MediaReadyCallback {
  return () => {
    if (settledRef.current) {
      return;
    }
    settledRef.current = true;
    onMediaReady?.();
  };
}
