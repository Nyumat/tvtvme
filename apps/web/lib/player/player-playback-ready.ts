type MoviPresentedFrameSource = {
  getRenderHealth?: () => { framesPresented?: number } | null;
  getStats?: () => Record<string, unknown> | null;
  framesPresented?: number;
};

export interface MoviHostElement extends HTMLElement {
  shadowRoot: ShadowRoot | null;
  currentTime?: number;
  paused?: boolean;
  playing?: boolean;
  ended?: boolean;
  /** Vendor flag. Format Unsupported does not emit an error event. */
  _isUnsupported?: boolean;
  /** Vendor decoder mode. "software" skips the error event. */
  _sw?: string;
  canvas?: HTMLCanvasElement | null;
  player?: MoviPresentedFrameSource | null;
  getRenderHealth?: () => { framesPresented?: number } | null;
  getStats?: () => Record<string, unknown> | null;
  framesPresented?: number;
}

const HAVE_CURRENT_DATA = 2;

const moviVideoActivityScore = (video: HTMLVideoElement): number => {
  let score = 0;
  if (hasDecodedVideoFrame(video)) {
    score += 100;
  }
  if (!video.paused) {
    score += 40;
  }
  if (video.readyState >= HAVE_CURRENT_DATA) {
    score += 20;
  }
  if (video.currentTime > 0) {
    score += Math.min(video.currentTime, 30);
  }
  return score;
};

const collectMoviVideoCandidates = (
  player: MoviHostElement,
): HTMLVideoElement[] => {
  const seen = new Set<HTMLVideoElement>();
  const push = (node: Element | null | undefined) => {
    if (node instanceof HTMLVideoElement) {
      seen.add(node);
    }
  };

  push(player.querySelector(':scope > video[slot="media"]'));
  player.querySelectorAll(":scope > video").forEach((node) => push(node));
  player.shadowRoot?.querySelectorAll("video").forEach((node) => push(node));

  return [...seen];
};

export function getMoviVideoElement(
  player: MoviHostElement,
): HTMLVideoElement | null {
  const candidates = collectMoviVideoCandidates(player);
  if (candidates.length === 0) {
    return null;
  }
  if (candidates.length === 1) {
    return candidates[0] ?? null;
  }

  return candidates.reduce((best, candidate) =>
    moviVideoActivityScore(candidate) > moviVideoActivityScore(best)
      ? candidate
      : best,
  );
}

export function hasDecodedVideoFrame(video: HTMLVideoElement): boolean {
  return video.videoWidth > 0 && video.videoHeight > 0;
}

export function isMoviVideoPlaybackReady(video: HTMLVideoElement): boolean {
  return video.readyState >= HAVE_CURRENT_DATA && hasDecodedVideoFrame(video);
}

export function isScrapeVideoMakingProgress(
  container: ParentNode | null | undefined,
): boolean {
  const video = container?.querySelector(".nyumat-scrape-player video");
  if (!(video instanceof HTMLVideoElement)) {
    return false;
  }

  return (
    hasDecodedVideoFrame(video) ||
    (video.readyState >= HAVE_CURRENT_DATA && video.currentTime > 0) ||
    video.paused === false
  );
}

const lastObservedTime = new WeakMap<MoviHostElement, number>();

const finiteFrameCount = (value: unknown): number | null => {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  return value;
};

const frameCountFromStats = (
  stats: Record<string, unknown> | null | undefined,
): number | null => {
  if (!stats) {
    return null;
  }
  return (
    finiteFrameCount(stats.framesPresented) ??
    finiteFrameCount(stats["Frames Rendered"])
  );
};

const readSourceFrameCount = (
  source: MoviPresentedFrameSource | null | undefined,
): number | null => {
  if (!source) {
    return null;
  }

  let saw = false;
  let max = 0;
  const take = (count: number | null) => {
    if (count === null) {
      return;
    }
    saw = true;
    max = Math.max(max, count);
  };

  if (typeof source.getRenderHealth === "function") {
    try {
      take(finiteFrameCount(source.getRenderHealth()?.framesPresented));
    } catch {
      // Vendor stats can throw while the decoder is torn down.
    }
  }
  if (typeof source.getStats === "function") {
    try {
      take(frameCountFromStats(source.getStats()));
    } catch {
      // Vendor stats can throw while the decoder is torn down.
    }
  }
  take(finiteFrameCount(source.framesPresented));
  return saw ? max : null;
};

/** Vendor frame counter, or null when this host does not expose one. */
const readPresentedFrameCount = (player: MoviHostElement): number | null => {
  const own = readSourceFrameCount(player);
  const inner = readSourceFrameCount(player.player);
  if (own === null) {
    return inner;
  }
  if (inner === null) {
    return own;
  }
  return Math.max(own, inner);
};

const playbackCanvases = (player: MoviHostElement): HTMLCanvasElement[] => {
  if (player.canvas instanceof HTMLCanvasElement) {
    return [player.canvas];
  }
  const root = player.shadowRoot;
  if (!root) {
    return [];
  }
  const found: HTMLCanvasElement[] = [];
  root.querySelectorAll("canvas").forEach((node) => {
    if (!(node instanceof HTMLCanvasElement)) {
      return;
    }
    if (node.closest(".movi-cover-art-overlay")) {
      return;
    }
    found.push(node);
  });
  return found;
};

/** Spread means a real image, not the clear color or cover-art canvas. */
const canvasHasVisiblePaint = (canvas: HTMLCanvasElement): boolean => {
  if (canvas.width <= 0 || canvas.height <= 0) {
    return false;
  }
  try {
    const probe = document.createElement("canvas");
    probe.width = 4;
    probe.height = 4;
    const ctx = probe.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      return false;
    }
    ctx.drawImage(canvas, 0, 0, 4, 4);
    const { data } = ctx.getImageData(0, 0, 4, 4);
    let min = 255;
    let max = 0;
    for (let i = 0; i < data.length; i += 4) {
      const lum =
        ((data[i] ?? 0) + (data[i + 1] ?? 0) + (data[i + 2] ?? 0)) / 3;
      if (lum < min) {
        min = lum;
      }
      if (lum > max) {
        max = lum;
      }
    }
    return max - min >= 6;
  } catch {
    return false;
  }
};

export function hasMoviPaintedFrame(player: MoviHostElement): boolean {
  if (collectMoviVideoCandidates(player).some(hasDecodedVideoFrame)) {
    return true;
  }
  const frames = readPresentedFrameCount(player);
  if (frames !== null) {
    return frames > 0;
  }
  return playbackCanvases(player).some(canvasHasVisiblePaint);
}

export function isMoviSoftwareDecoding(player: MoviHostElement): boolean {
  if (player._sw === "software") {
    return true;
  }
  try {
    return player.getAttribute("sw") === "software";
  } catch {
    return false;
  }
}

const clockMoved = (player: MoviHostElement, time: number): boolean => {
  const previous = lastObservedTime.get(player);
  if (previous === undefined || Math.abs(time - previous) > 0.01) {
    lastObservedTime.set(player, time);
    return true;
  }
  return false;
};

const hostClockIsAdvancing = (player: MoviHostElement): boolean => {
  if (player.playing !== true) {
    return false;
  }

  if (collectMoviVideoCandidates(player).some(hasDecodedVideoFrame)) {
    return false;
  }

  const hostTime = player.currentTime;
  if (
    typeof hostTime !== "number" ||
    !Number.isFinite(hostTime) ||
    hostTime <= 0.25
  ) {
    return false;
  }

  return clockMoved(player, hostTime);
};

export function isMoviPlayerMakingProgress(player: MoviHostElement): boolean {
  if (!hasMoviPaintedFrame(player)) {
    return false;
  }

  const video = getMoviVideoElement(player);
  if (video && hasDecodedVideoFrame(video)) {
    // A decoded frame with a frozen currentTime is a stall, not progress.
    return clockMoved(player, video.currentTime);
  }

  return hostClockIsAdvancing(player);
}

export function resetMoviProgressObservation(player: MoviHostElement): void {
  lastObservedTime.delete(player);
}

export function isMoviHostPlaybackReady(player: MoviHostElement): boolean {
  return hasMoviPaintedFrame(player);
}

export const MOVI_NO_FRAME_TIMEOUT_MS = 12_000;
export const MOVI_SOFTWARE_NO_FRAME_TIMEOUT_MS = 8_000;

export type MoviWatchGiveUp = "no-frame" | "stall";
export type MoviWatchAction =
  | "unsupported"
  | MoviWatchGiveUp
  | "progress"
  | "wait";

export function evaluateMoviPlaybackWatch(
  player: MoviHostElement | null,
  options: {
    startedAt: number;
    now: number;
    lastProgressAt: number;
    stallTimeoutMs: number;
  },
): MoviWatchAction {
  if (player?._isUnsupported) {
    return "unsupported";
  }
  if (!player) {
    return "wait";
  }

  if (!hasMoviPaintedFrame(player)) {
    const elapsed = options.now - options.startedAt;
    const limit = isMoviSoftwareDecoding(player)
      ? MOVI_SOFTWARE_NO_FRAME_TIMEOUT_MS
      : MOVI_NO_FRAME_TIMEOUT_MS;
    return elapsed >= limit ? "no-frame" : "wait";
  }

  if (player.paused === true || player.ended === true) {
    return "progress";
  }

  if (isMoviPlayerMakingProgress(player)) {
    return "progress";
  }

  if (options.now - options.lastProgressAt >= options.stallTimeoutMs) {
    return "stall";
  }

  return "wait";
}

export function startMoviPlaybackWatch(
  getPlayer: () => MoviHostElement | null,
  options: {
    stallTimeoutMs: number;
    onUnsupported: () => void;
    onGiveUp: (reason: MoviWatchGiveUp) => void;
    onProgress?: () => void;
    pollMs?: number;
  },
): () => void {
  let startedAt: number | null = null;
  let lastProgressAt = Date.now();
  let deadlinesArmed = false;
  let gaveUp = false;
  let softwareTimer = 0;
  let noFrameTimer = 0;
  let pollTimer = 0;

  const tick = () => {
    if (gaveUp) {
      return;
    }
    const player = getPlayer();
    if (!player) {
      return;
    }
    if (startedAt === null) {
      startedAt = Date.now();
      lastProgressAt = startedAt;
    }
    if (!deadlinesArmed) {
      deadlinesArmed = true;
      softwareTimer = window.setTimeout(
        tick,
        MOVI_SOFTWARE_NO_FRAME_TIMEOUT_MS,
      );
      noFrameTimer = window.setTimeout(tick, MOVI_NO_FRAME_TIMEOUT_MS);
    }

    const action = evaluateMoviPlaybackWatch(player, {
      startedAt,
      now: Date.now(),
      lastProgressAt,
      stallTimeoutMs: options.stallTimeoutMs,
    });
    if (action === "unsupported") {
      gaveUp = true;
      options.onUnsupported();
      return;
    }
    if (action === "no-frame" || action === "stall") {
      gaveUp = true;
      options.onGiveUp(action);
      return;
    }
    if (action === "progress") {
      lastProgressAt = Date.now();
      options.onProgress?.();
    }
  };

  const pollMs = options.pollMs ?? 5_000;
  const schedule = () => {
    if (gaveUp) {
      return;
    }
    const player = getPlayer();
    const waiting =
      startedAt === null || (player ? !hasMoviPaintedFrame(player) : true);
    pollTimer = window.setTimeout(
      () => {
        tick();
        schedule();
      },
      waiting ? 250 : pollMs,
    );
  };

  tick();
  schedule();

  return () => {
    window.clearTimeout(pollTimer);
    window.clearTimeout(softwareTimer);
    window.clearTimeout(noFrameTimer);
  };
}

const MOVI_READY_POLL_MS = 250;
const MOVI_VIDEO_READY_EVENTS = [
  "playing",
  "loadeddata",
  "loadedmetadata",
  "timeupdate",
  "resize",
] as const;
const MOVI_HOST_READY_EVENTS = [
  "loadeddata",
  "timeupdate",
  "statechange",
] as const;

export function subscribeMoviPlaybackReady(
  player: MoviHostElement,
  onReady: () => void,
): () => void {
  let settled = false;
  let boundVideo: HTMLVideoElement | null = null;

  const bindVideo = (video: HTMLVideoElement | null) => {
    if (video === boundVideo) {
      return;
    }
    if (boundVideo) {
      for (const type of MOVI_VIDEO_READY_EVENTS) {
        boundVideo.removeEventListener(type, notify);
      }
    }
    boundVideo = video;
    if (!boundVideo) {
      return;
    }
    for (const type of MOVI_VIDEO_READY_EVENTS) {
      boundVideo.addEventListener(type, notify);
    }
  };

  const cleanup = () => {
    window.clearInterval(interval);
    bindVideo(null);
    for (const type of MOVI_HOST_READY_EVENTS) {
      player.removeEventListener(type, notify);
    }
  };

  const notify = () => {
    if (settled) {
      return;
    }
    bindVideo(getMoviVideoElement(player));
    if (!isMoviHostPlaybackReady(player)) {
      return;
    }
    settled = true;
    cleanup();
    onReady();
  };

  for (const type of MOVI_HOST_READY_EVENTS) {
    player.addEventListener(type, notify);
  }
  const interval = window.setInterval(notify, MOVI_READY_POLL_MS);
  notify();

  return () => {
    settled = true;
    cleanup();
  };
}
