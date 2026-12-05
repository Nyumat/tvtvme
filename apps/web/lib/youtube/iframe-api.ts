"use client";

/**
 * Lazy singleton loader for the YouTube IFrame API, shared by the card hover
 * preview layer. The media detail hero injects the same script tag directly;
 * `window.YT?.Player` short-circuits when it is already present.
 */

export type YouTubePlayerVars = {
  autoplay?: number;
  controls?: number;
  rel?: number;
  fs?: number;
  iv_load_policy?: number;
  modestbranding?: number;
  playsinline?: number;
  loop?: number;
  playlist?: string;
  disablekb?: number;
  mute?: number;
};

export type YouTubePlayerInstance = {
  destroy: () => void;
  playVideo?: () => void;
  pauseVideo?: () => void;
  mute?: () => void;
  unMute?: () => void;
  setVolume?: (volume: number) => void;
  loadVideoById?: (videoId: string) => void;
  cueVideoById?: (videoId: string) => void;
  getPlayerState?: () => number;
  getIframe?: () => HTMLElement | null;
};

export type YouTubeApi = {
  Player: new (
    element: HTMLElement | string,
    options: {
      videoId?: string;
      width?: string | number;
      height?: string | number;
      playerVars?: YouTubePlayerVars;
      events?: {
        onReady?: (event: { target: YouTubePlayerInstance }) => void;
        onStateChange?: (event: {
          data: number;
          target: YouTubePlayerInstance;
        }) => void;
        onError?: (event: unknown) => void;
      };
    },
  ) => YouTubePlayerInstance;
  PlayerState?: {
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
};

let apiPromise: Promise<YouTubeApi | null> | null = null;
const API_LOAD_TIMEOUT_MS = 15_000;

export const loadYouTubeIframeApi = (): Promise<YouTubeApi | null> => {
  if (typeof window === "undefined") {
    return Promise.resolve(null);
  }

  const existing = (window as unknown as { YT?: YouTubeApi }).YT;
  if (existing?.Player) {
    return Promise.resolve(existing);
  }

  if (apiPromise) {
    return apiPromise;
  }

  apiPromise = new Promise<YouTubeApi | null>((resolve) => {
    const win = window as unknown as {
      YT?: YouTubeApi;
      onYouTubeIframeAPIReady?: () => void;
    };
    const previousReady = win.onYouTubeIframeAPIReady;

    const alreadyRequested = document.querySelector<HTMLScriptElement>(
      'script[src*="youtube.com/iframe_api"]',
    );
    const tag = alreadyRequested ?? document.createElement("script");
    let settled = false;
    let poll = 0;
    const finish = (api: YouTubeApi | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      window.clearInterval(poll);
      tag.removeEventListener("error", onError);
      if (win.onYouTubeIframeAPIReady === onReady) {
        win.onYouTubeIframeAPIReady = previousReady;
      }
      if (!api) {
        tag.remove();
        apiPromise = null;
      }
      resolve(api);
    };
    const onError = () => finish(null);
    const onReady = () => {
      try {
        previousReady?.();
      } finally {
        finish(win.YT?.Player ? win.YT : null);
      }
    };
    const timeout = setTimeout(onError, API_LOAD_TIMEOUT_MS);
    // The hero's Next script can fire `onYouTubeIframeAPIReady` before this
    // waiter attaches. Poll so a ready API is not treated as a stalled script.
    poll = window.setInterval(() => {
      if (win.YT?.Player) finish(win.YT);
    }, 200);
    win.onYouTubeIframeAPIReady = onReady;
    tag.addEventListener("error", onError, { once: true });

    if (!alreadyRequested) {
      tag.src = "https://www.youtube.com/iframe_api";
      tag.async = true;
      document.head.appendChild(tag);
    }
  });

  return apiPromise;
};
