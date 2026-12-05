import type {
  ErrorData,
  Level,
  LevelDetails,
  LoaderStats,
  VariableMap,
} from "hls.js";
import Hls, { M3U8Parser, type Fragment } from "hls.js";

import { isHlsTilesPlaylistUrl } from "@/lib/scrape/hls-tiles";

const STALL_RECOVERY_DETAILS = new Set([
  "bufferStalledError",
  "bufferSeekOverHole",
  "bufferNudgeOnStall",
]);

const STALL_RECOVERY_COOLDOWN_MS = 2_000;
const STALL_RECOVERY_STARTUP_GRACE_MS = 5_000;
const UNRECOVERABLE_HLS_HTTP_STATUS = new Set([403, 404, 410, 451]);

export const PLAYING_FRAG_LOADING_TIMEOUT_MS = 45_000;
export const PLAYING_FRAG_LOADING_MAX_RETRY = 2;

type FragLoadBudgetConfig = {
  fragLoadingTimeOut?: number;
  fragLoadingMaxRetry?: number;
  fragLoadPolicy?: {
    default: {
      maxTimeToFirstByteMs: number;
      maxLoadTimeMs: number;
      timeoutRetry: { maxNumRetry: number } | null;
      errorRetry: { maxNumRetry: number } | null;
    };
  };
};

/**
 * hls.js 1.6 reads `fragLoadPolicy` for each request. Writing the deprecated
 * timeout fields alone leaves the loader on the startup budget.
 */
export const applyPlayingFragLoadBudget = (
  config: FragLoadBudgetConfig,
): void => {
  config.fragLoadingTimeOut = PLAYING_FRAG_LOADING_TIMEOUT_MS;
  config.fragLoadingMaxRetry = PLAYING_FRAG_LOADING_MAX_RETRY;
  const policy = config.fragLoadPolicy?.default;
  if (!policy) {
    return;
  }

  policy.maxLoadTimeMs = PLAYING_FRAG_LOADING_TIMEOUT_MS;
  policy.maxTimeToFirstByteMs = Math.min(policy.maxTimeToFirstByteMs, 20_000);
  if (policy.timeoutRetry) {
    policy.timeoutRetry.maxNumRetry = PLAYING_FRAG_LOADING_MAX_RETRY;
  }
  if (policy.errorRetry) {
    policy.errorRetry.maxNumRetry = PLAYING_FRAG_LOADING_MAX_RETRY;
  }
};

/** HLS renditions without a parsed height show up as "0p" in Vidstack's quality menu. */
export const isRenderableVideoQualityHeight = (height: number): boolean =>
  Number.isFinite(height) && height > 0;

const hlsLevelUrl = (level: Level): string => {
  const raw = level.url ?? "";
  return Array.isArray(raw) ? (raw[0] ?? "") : raw;
};

const isTilesLevel = (level: Level): boolean =>
  isHlsTilesPlaylistUrl(hlsLevelUrl(level));

const inferHeightFromLevel = (level: Level): number => {
  if (isRenderableVideoQualityHeight(level.height)) {
    return level.height;
  }

  const rawUrl = level.url ?? "";
  const url = Array.isArray(rawUrl) ? (rawUrl[0] ?? "") : rawUrl;
  const match = url.match(/\/(\d{3,4})p\//i);
  if (!match?.[1]) {
    return 0;
  }

  const height = Number.parseInt(match[1], 10);
  return Number.isFinite(height) && height > 0 ? height : 0;
};

const normalizeLevelHeights = (levels: Level[]) => {
  for (const level of levels) {
    const inferred = inferHeightFromLevel(level);
    if (inferred > 0) {
      Object.assign(level, { height: inferred });
    }
  }
};

const stripInvalidLevels = (levels: Level[]) => {
  const withoutTiles = levels.filter((level) => !isTilesLevel(level));
  const source = withoutTiles.length > 0 ? withoutTiles : levels;
  const renderable = source.filter((level) =>
    isRenderableVideoQualityHeight(inferHeightFromLevel(level)),
  );

  if (renderable.length === 0) {
    return source;
  }

  return renderable;
};

export const isRecoverableScrapeHlsStall = (detail: ErrorData) =>
  !detail.fatal &&
  Boolean(detail.details && STALL_RECOVERY_DETAILS.has(detail.details));

export const pickHighestHlsLevelIndex = (levels: readonly Level[]): number => {
  let bestIndex = 0;
  let bestHeight = 0;

  for (let index = 0; index < levels.length; index += 1) {
    const level = levels[index]!;
    if (isTilesLevel(level)) continue;
    const height = inferHeightFromLevel(level);
    if (height > bestHeight) {
      bestHeight = height;
      bestIndex = index;
    }
  }

  return bestIndex;
};

/** Smallest renderable rung. The first segment has to finish before a frame exists. */
export const pickStartupHlsLevelIndex = (levels: readonly Level[]): number => {
  let bestIndex = 0;
  let bestHeight = Number.POSITIVE_INFINITY;

  for (let index = 0; index < levels.length; index += 1) {
    const level = levels[index]!;
    if (isTilesLevel(level)) continue;
    const height = inferHeightFromLevel(level);
    if (height > 0 && height < bestHeight) {
      bestHeight = height;
      bestIndex = index;
    }
  }

  return bestIndex;
};

export const pickNextLowerHlsLevelIndex = (
  levels: readonly Level[],
  currentLevel: number,
): number | null => {
  if (currentLevel < 0 || currentLevel >= levels.length || levels.length < 2) {
    return null;
  }

  const currentHeight = inferHeightFromLevel(levels[currentLevel]!);
  let bestIndex: number | null = null;
  let bestHeight = Number.NEGATIVE_INFINITY;

  for (let index = 0; index < levels.length; index += 1) {
    if (index === currentLevel) {
      continue;
    }

    const level = levels[index]!;
    if (isTilesLevel(level)) continue;
    const height = inferHeightFromLevel(level);
    if (height <= 0 || height >= currentHeight || height <= bestHeight) {
      continue;
    }

    bestHeight = height;
    bestIndex = index;
  }

  return bestIndex;
};

/** Next renderable rung above `currentLevel`, by height. One step, not the top. */
export const pickNextHigherHlsLevelIndex = (
  levels: readonly Level[],
  currentLevel: number,
): number | null => {
  if (currentLevel < 0 || currentLevel >= levels.length || levels.length < 2) {
    return null;
  }

  const currentHeight = inferHeightFromLevel(levels[currentLevel]!);
  let bestIndex: number | null = null;
  let bestHeight = Number.POSITIVE_INFINITY;

  for (let index = 0; index < levels.length; index += 1) {
    if (index === currentLevel) {
      continue;
    }

    const level = levels[index]!;
    if (isTilesLevel(level)) continue;
    const height = inferHeightFromLevel(level);
    if (height <= 0 || height <= currentHeight || height >= bestHeight) {
      continue;
    }

    bestHeight = height;
    bestIndex = index;
  }

  return bestIndex;
};

const CLIMB_LOAD_RATIO = 0.5;
/** Predicted next-rung download must finish inside this fraction of its duration. */
export const UPGRADE_MAX_LOAD_RATIO = 0.9;
/** Do not spend the last seconds of buffer on an upgrade. */
export const UPGRADE_MIN_BUFFER_SECONDS = 6;
export const UPGRADE_BUFFER_MARGIN_SECONDS = 2;
/** Abort an in-flight upgrade while this much buffer is still playable. */
export const UPGRADE_ABORT_BUFFER_SECONDS = 3.5;
export const UPGRADE_COOLDOWN_MS = 12_000;
export const SLOW_LOAD_RATIO = 0.85;
/** A segment slower than realtime steps down while the buffer is still this full. */
export const SLOW_STEPDOWN_MAX_BUFFER_SECONDS = 22;
/** Leave an upgrade alone while this much video is already queued. */
const UPGRADE_ABORT_MAX_BUFFER_SECONDS = 12;
const UPGRADE_ABORT_MIN_ELAPSED_MS = 700;
const UPGRADE_ABORT_MARGIN_MS = 1_500;
const UPGRADE_ABORT_MIN_SAMPLE_BYTES = 64_000;
const UPGRADE_ABORT_UNSAMPLED_MS = 1_500;
const BUFFER_WATCH_MS = 200;
const PLAYLIST_PREFETCH_ATTEMPTS = 2;

export type TimedFragment = {
  duration?: number;
  level?: number;
  abortRequests?: () => void;
  stats?: {
    loaded?: number;
    total?: number;
    loading?: {
      start?: number;
      end?: number;
    };
  };
};

/** True when the fragment's download finished in less than half its duration. */
export const fragmentArrivedWithinHalfDuration = (
  fragment: TimedFragment,
): boolean => {
  const start = fragment.stats?.loading?.start;
  const end = fragment.stats?.loading?.end;
  const duration = fragment.duration;
  if (
    typeof start !== "number" ||
    typeof end !== "number" ||
    typeof duration !== "number" ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    end <= start
  ) {
    return false;
  }

  return end - start < duration * 1000 * CLIMB_LOAD_RATIO;
};

export const fragmentLoadMilliseconds = (
  fragment: TimedFragment,
): number | null => {
  const start = fragment.stats?.loading?.start;
  const end = fragment.stats?.loading?.end;
  if (
    typeof start !== "number" ||
    typeof end !== "number" ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    end <= start
  ) {
    return null;
  }

  return end - start;
};

const levelBitrate = (level: Level | undefined): number => {
  const bitrate = level?.bitrate;
  return typeof bitrate === "number" && Number.isFinite(bitrate) && bitrate > 0
    ? bitrate
    : 0;
};

/**
 * Seconds the next rung would take at the throughput of the fragment that just
 * finished. Uses the playlist bitrate when present, otherwise pixel area.
 */
export const predictNextRungLoadSeconds = (input: {
  loadMs: number;
  loadedBytes: number | null;
  durationSec: number;
  currentHeight: number;
  nextHeight: number;
  nextBitrate: number;
}): number | null => {
  if (
    input.loadMs <= 0 ||
    !Number.isFinite(input.durationSec) ||
    input.durationSec <= 0
  ) {
    return null;
  }

  if (input.nextBitrate > 0 && input.loadedBytes && input.loadedBytes > 0) {
    const bitsPerSecond = (input.loadedBytes * 8 * 1000) / input.loadMs;
    if (bitsPerSecond <= 0) {
      return null;
    }
    return (input.nextBitrate * input.durationSec) / bitsPerSecond;
  }

  if (input.currentHeight > 0 && input.nextHeight > input.currentHeight) {
    const ratio = input.nextHeight / input.currentHeight;
    return (input.loadMs / 1000) * ratio * ratio;
  }

  return null;
};

export const upgradeFitsPlayback = (input: {
  predictedLoadSec: number;
  durationSec: number;
  bufferAheadSec: number;
}): boolean =>
  input.predictedLoadSec < input.durationSec * UPGRADE_MAX_LOAD_RATIO &&
  input.predictedLoadSec + UPGRADE_BUFFER_MARGIN_SECONDS <
    input.bufferAheadSec &&
  input.bufferAheadSec >= UPGRADE_MIN_BUFFER_SECONDS;

/**
 * True when an in-flight upgrade will miss the buffer that is already queued.
 * A thin buffer aborts immediately. A fat buffer aborts once a real byte sample
 * says the rest of the segment will eat the margin.
 */
export const upgradeDownloadOverrunsBuffer = (input: {
  elapsedMs: number;
  loadedBytes: number;
  totalBytes: number;
  bitrate: number;
  durationSec: number;
  bufferAheadSec: number;
}): boolean => {
  if (
    input.elapsedMs < UPGRADE_ABORT_MIN_ELAPSED_MS ||
    !Number.isFinite(input.bufferAheadSec)
  ) {
    return false;
  }

  if (input.totalBytes > 0 && input.loadedBytes / input.totalBytes >= 0.9) {
    return false;
  }

  if (input.bufferAheadSec >= UPGRADE_ABORT_MAX_BUFFER_SECONDS) {
    return false;
  }

  if (input.bufferAheadSec < UPGRADE_ABORT_BUFFER_SECONDS) {
    return true;
  }

  // A few bytes after a long wait is time-to-first-byte, not throughput.
  // Aborting that on a full buffer drops a rung that is still fine.
  if (input.loadedBytes < UPGRADE_ABORT_MIN_SAMPLE_BYTES) {
    return (
      input.elapsedMs >= UPGRADE_ABORT_UNSAMPLED_MS &&
      input.bufferAheadSec < UPGRADE_MIN_BUFFER_SECONDS
    );
  }

  const expectedBytes =
    input.totalBytes > 0
      ? input.totalBytes
      : input.bitrate > 0 && input.durationSec > 0
        ? (input.bitrate * input.durationSec) / 8
        : 0;
  if (expectedBytes <= 0) {
    return false;
  }

  const remainingMs =
    ((expectedBytes - input.loadedBytes) * input.elapsedMs) / input.loadedBytes;
  return remainingMs + UPGRADE_ABORT_MARGIN_MS > input.bufferAheadSec * 1000;
};

const levelPlaylistUrl = (level: Level | undefined): string | null => {
  if (!level) {
    return null;
  }

  const rawUrl = level.url as unknown;
  if (typeof rawUrl === "string" && rawUrl.length > 0) {
    return rawUrl;
  }
  if (Array.isArray(rawUrl)) {
    const first = rawUrl.find(
      (entry) => typeof entry === "string" && entry.length > 0,
    );
    return typeof first === "string" ? first : null;
  }

  return null;
};

const levelDetailsReady = (level: Level | undefined): boolean => {
  const details = level?.details;
  if (!details || details.live === true) {
    return false;
  }

  if (Array.isArray(details.fragments) && details.fragments.length === 0) {
    return false;
  }

  return true;
};

/** Parse a variant playlist. Live or empty playlists stay unset so hls.js is not asked to wait on them. */
export const parseVariantPlaylist = (
  text: string,
  baseUrl: string,
  levelIndex: number,
  variableList: VariableMap | null,
): LevelDetails | null => {
  if (!text || !M3U8Parser.isMediaPlaylist(text)) {
    return null;
  }

  const details = M3U8Parser.parseLevelPlaylist(
    text,
    baseUrl,
    levelIndex,
    "main" as unknown as Parameters<typeof M3U8Parser.parseLevelPlaylist>[3],
    0,
    variableList,
  );
  if (details.playlistParsingError || details.fragments.length === 0) {
    return null;
  }

  if (details.live && details.type !== "VOD") {
    return null;
  }

  if (details.live) {
    details.live = false;
  }

  return details;
};

export const nextScrapeHlsLevelAfterError = (
  levels: readonly Level[],
  currentLevel: number,
): number | null => {
  const lower = pickNextLowerHlsLevelIndex(levels, currentLevel);
  if (lower !== null) {
    return lower;
  }

  if (currentLevel >= 0 && levels.length > 1) {
    return -1;
  }

  return null;
};

export type BufferedMediaLike = {
  currentTime: number;
  buffered: {
    length: number;
    start: (index: number) => number;
    end: (index: number) => number;
  };
};

export const bufferedAheadSeconds = (
  media: BufferedMediaLike | null,
): number => {
  if (!media || media.buffered.length === 0) {
    return 0;
  }

  const playhead = media.currentTime;
  for (let index = 0; index < media.buffered.length; index += 1) {
    const start = media.buffered.start(index);
    const end = media.buffered.end(index);
    if (playhead >= start && playhead <= end) {
      return Math.max(0, end - playhead);
    }
  }

  return 0;
};

export const isScrapeHlsMidstream = (
  media: BufferedMediaLike | null,
): boolean => {
  if (!media) {
    return false;
  }

  return media.currentTime > 1 || bufferedAheadSeconds(media) > 1;
};

export const hlsErrorHttpStatus = (
  detail: Pick<ErrorData, "response">,
): number | undefined => {
  const code = detail.response?.code;
  return typeof code === "number" && Number.isFinite(code) ? code : undefined;
};

export const isUnrecoverableScrapeHlsError = (detail: ErrorData): boolean => {
  const status = hlsErrorHttpStatus(detail);
  if (status !== undefined && UNRECOVERABLE_HLS_HTTP_STATUS.has(status)) {
    return true;
  }

  return (
    detail.type === Hls.ErrorTypes.MUX_ERROR ||
    detail.type === Hls.ErrorTypes.KEY_SYSTEM_ERROR
  );
};

export type ScrapeHlsRecoveryBudget = {
  network: number;
  media: number;
};

export const scrapeHlsRecoveryBudget = (
  bufferedAhead: number,
): ScrapeHlsRecoveryBudget => {
  if (bufferedAhead >= 10) {
    return { network: 3, media: 2 };
  }

  if (bufferedAhead >= 3) {
    return { network: 2, media: 1 };
  }

  return { network: 1, media: 1 };
};

export type ScrapeHlsFatalRecoveryAction =
  | "fail-fast"
  | "unrecoverable"
  | "recover-network"
  | "recover-media"
  | "exhausted";

export const decideScrapeHlsFatalRecovery = (input: {
  midstream: boolean;
  unrecoverable: boolean;
  errorType: ErrorData["type"] | undefined;
  networkRetries: number;
  mediaRetries: number;
  budget: ScrapeHlsRecoveryBudget;
}): ScrapeHlsFatalRecoveryAction => {
  if (!input.midstream) {
    return "fail-fast";
  }

  if (input.unrecoverable) {
    return "unrecoverable";
  }

  if (
    input.errorType === Hls.ErrorTypes.NETWORK_ERROR &&
    input.networkRetries < input.budget.network
  ) {
    return "recover-network";
  }

  if (
    input.errorType === Hls.ErrorTypes.MEDIA_ERROR &&
    input.mediaRetries < input.budget.media
  ) {
    return "recover-media";
  }

  return "exhausted";
};

export const shouldFailoverScrapeHlsFatal = (
  detail: ErrorData,
  midstream: boolean,
): boolean => {
  if (!detail.fatal) {
    return false;
  }

  if (!midstream) {
    return true;
  }

  return isUnrecoverableScrapeHlsError(detail);
};

const markHlsErrorNonFatal = (detail: ErrorData): void => {
  detail.fatal = false;
};

const resumeLoadPosition = (hls: Hls): number => {
  const resumeAt = hls.media?.currentTime;
  return typeof resumeAt === "number" && Number.isFinite(resumeAt)
    ? resumeAt
    : -1;
};

export type ScrapeHlsInstanceOptions = {
  onRecoveryExhausted?: (detail: ErrorData) => void;
};

export const configureScrapeHlsInstance = (
  hls: Hls,
  options?: ScrapeHlsInstanceOptions,
) => {
  let lastStallRecoveryAt = 0;
  let manifestLoadedAt = 0;
  let networkRetries = 0;
  let mediaRetries = 0;
  let tightenedLoading = false;
  let downshifted = false;
  let assignedLevel: number | null = null;
  let qualityLocked = false;
  let upgradeBlockedUntil = 0;
  let inflightMain: TimedFragment | null = null;
  let climbTarget: {
    index: number;
    predictedSec: number;
    durationSec: number;
  } | null = null;
  const prefetching = new Set<number>();
  const prefetchAttempts = new Map<number, number>();
  const prefetchLoaders = new Set<{ abort: () => void; destroy: () => void }>();

  hls.config.maxStarvationDelay = 0;
  hls.config.abrBandWidthUpFactor = 0.9;
  // Read on the next startLoad. The constructor flag is what skips the
  // throwaway bandwidth fragment; this covers a provider that omitted it.
  hls.config.testBandwidth = false;
  hls.config.startFragPrefetch = true;

  const userMovedQuality = (): boolean => {
    if (qualityLocked) {
      return true;
    }

    if (assignedLevel === null) {
      return false;
    }

    // manualLevel updates when the quality menu sets currentLevel. The
    // currentLevel getter stays on the fragment already in the buffer.
    const manual = hls.manualLevel;
    if (typeof manual === "number" && manual !== assignedLevel) {
      qualityLocked = true;
      return true;
    }

    return false;
  };

  const rememberInflight = (fragment: TimedFragment | undefined) => {
    if (
      !fragment ||
      (fragment as { type?: string }).type !== "main" ||
      typeof (fragment as { sn?: unknown }).sn !== "number"
    ) {
      return;
    }
    inflightMain = fragment;
  };

  const abortInflightFragment = (fragment: TimedFragment) => {
    if (typeof fragment.abortRequests === "function") {
      fragment.abortRequests();
    }

    // Drop the slow request, then startLoad from the playhead so the next
    // rung is requested. startLoad seeks only forward, and only while a
    // buffered range is still ahead of the playhead.
    hls.trigger(Hls.Events.FRAG_LOAD_EMERGENCY_ABORTED, {
      frag: fragment as unknown as Fragment,
      part: null,
      stats: (fragment.stats ?? {}) as unknown as LoaderStats,
    });
    const resumeAt = hls.media?.currentTime;
    if (
      typeof resumeAt === "number" &&
      Number.isFinite(resumeAt) &&
      resumeAt > 1 &&
      bufferedAheadSeconds(hls.media) > 1
    ) {
      hls.startLoad(resumeAt);
    }
  };

  const applyLowerLevel = (abortInFlight: boolean): boolean => {
    if (userMovedQuality() || assignedLevel === null) {
      return false;
    }

    const lower = pickNextLowerHlsLevelIndex(hls.levels, assignedLevel);
    if (lower === null) {
      return false;
    }

    const fragment = inflightMain;
    assignedLevel = lower;
    climbTarget = null;
    upgradeBlockedUntil = Date.now() + UPGRADE_COOLDOWN_MS;
    hls.loadLevel = lower;
    inflightMain = null;
    if (abortInFlight && fragment) {
      abortInflightFragment(fragment);
    }
    return true;
  };

  const tryCommitClimb = () => {
    const target = climbTarget;
    if (!target || userMovedQuality() || assignedLevel === null) {
      return;
    }
    if (Date.now() < upgradeBlockedUntil) {
      return;
    }
    if (
      pickNextHigherHlsLevelIndex(hls.levels, assignedLevel) !== target.index
    ) {
      return;
    }
    if (!levelDetailsReady(hls.levels[target.index])) {
      return;
    }

    const ahead = bufferedAheadSeconds(hls.media);
    if (
      !hls.media ||
      !upgradeFitsPlayback({
        predictedLoadSec: target.predictedSec,
        durationSec: target.durationSec,
        bufferAheadSec: ahead,
      })
    ) {
      return;
    }

    assignedLevel = target.index;
    climbTarget = null;
    // loadLevel waits for the current fragment. It only skips the playlist
    // fetch when details are already on the level.
    hls.loadLevel = target.index;
  };

  const beginPlaylistPrefetch = (index: number) => {
    if (prefetching.has(index) || levelDetailsReady(hls.levels[index])) {
      return;
    }

    const attempts = prefetchAttempts.get(index) ?? 0;
    if (attempts >= PLAYLIST_PREFETCH_ATTEMPTS) {
      return;
    }

    const level = hls.levels[index];
    const url = levelPlaylistUrl(level);
    const LoaderCtor = hls.config.loader;
    if (!level || !url || typeof LoaderCtor !== "function") {
      return;
    }

    prefetchAttempts.set(index, attempts + 1);
    prefetching.add(index);
    let loader: { abort: () => void; destroy: () => void; load: Function };
    try {
      loader = new LoaderCtor(hls.config);
    } catch {
      prefetching.delete(index);
      return;
    }
    prefetchLoaders.add(loader);

    const finish = () => {
      prefetching.delete(index);
      prefetchLoaders.delete(loader);
      loader.destroy();
    };
    const policy = hls.config.playlistLoadPolicy?.default ?? {
      maxTimeToFirstByteMs: 20_000,
      maxLoadTimeMs: 20_000,
      timeoutRetry: {
        maxNumRetry: 1,
        retryDelayMs: 0,
        maxRetryDelayMs: 0,
      },
      errorRetry: {
        maxNumRetry: 1,
        retryDelayMs: 0,
        maxRetryDelayMs: 0,
      },
    };
    const variableList =
      hls.levels.find((entry) => entry.details?.variableList)?.details
        ?.variableList ?? null;

    loader.load(
      { url, responseType: "text" },
      {
        loadPolicy: policy,
        maxRetry: 1,
        timeout: policy.maxLoadTimeMs,
        retryDelay: 0,
        maxRetryDelay: 0,
      },
      {
        onSuccess: (response: {
          url?: string;
          data?: string | ArrayBuffer;
        }) => {
          finish();
          const text =
            typeof response.data === "string"
              ? response.data
              : response.data instanceof ArrayBuffer
                ? new TextDecoder().decode(response.data)
                : "";
          const details = parseVariantPlaylist(
            text,
            response.url || url,
            index,
            variableList,
          );
          const target = hls.levels[index];
          if (!details || !target || levelDetailsReady(target)) {
            return;
          }
          target.details = details;
          if (climbTarget?.index === index) {
            tryCommitClimb();
          }
        },
        onError: () => {
          finish();
        },
        onTimeout: () => {
          finish();
        },
      },
    );
  };

  const ensurePlaylistPrefetch = () => {
    if (assignedLevel === null) {
      return;
    }

    for (let index = 0; index < hls.levels.length; index += 1) {
      if (index === assignedLevel) {
        continue;
      }
      beginPlaylistPrefetch(index);
    }
  };

  const watchUpgradeBuffer = () => {
    const fragment = inflightMain;
    if (!fragment || userMovedQuality() || assignedLevel === null) {
      return;
    }

    const started = fragment.stats?.loading?.start;
    if (typeof started !== "number" || !Number.isFinite(started)) {
      return;
    }

    const inflightLevel =
      typeof fragment.level === "number" ? fragment.level : assignedLevel;
    if (pickNextLowerHlsLevelIndex(hls.levels, inflightLevel) === null) {
      return;
    }

    const ahead = bufferedAheadSeconds(hls.media);
    if (!hls.media) {
      return;
    }

    const loaded =
      typeof fragment.stats?.loaded === "number" ? fragment.stats.loaded : 0;
    const total =
      typeof fragment.stats?.total === "number" ? fragment.stats.total : 0;
    if (
      !upgradeDownloadOverrunsBuffer({
        elapsedMs: performance.now() - started,
        loadedBytes: loaded,
        totalBytes: total,
        bitrate: levelBitrate(hls.levels[inflightLevel]),
        durationSec:
          typeof fragment.duration === "number" ? fragment.duration : 0,
        bufferAheadSec: ahead,
      })
    ) {
      return;
    }

    if (inflightLevel !== assignedLevel && !userMovedQuality()) {
      assignedLevel = inflightLevel;
    }
    applyLowerLevel(true);
  };

  const bufferWatch = setInterval(watchUpgradeBuffer, BUFFER_WATCH_MS);
  if (
    typeof bufferWatch === "object" &&
    bufferWatch !== null &&
    "unref" in bufferWatch
  ) {
    bufferWatch.unref();
  }
  hls.on(Hls.Events.DESTROYING, () => {
    clearInterval(bufferWatch);
    for (const loader of prefetchLoaders) {
      loader.abort();
      loader.destroy();
    }
    prefetchLoaders.clear();
  });

  const downshiftOnError = () => {
    if (qualityLocked || downshifted) {
      return;
    }

    const nextLevel = nextScrapeHlsLevelAfterError(
      hls.levels,
      hls.currentLevel,
    );
    if (nextLevel === null) {
      return;
    }

    downshifted = true;
    assignedLevel = nextLevel;
    hls.currentLevel = nextLevel;
  };

  hls.on(Hls.Events.MANIFEST_PARSED, () => {
    manifestLoadedAt = Date.now();
    normalizeLevelHeights(hls.levels);
    hls.levels.splice(0, hls.levels.length, ...stripInvalidLevels(hls.levels));
    qualityLocked = true;
    assignedLevel = null;
    if (hls.levels.length === 0) {
      return;
    }
    // Lock the best rendition before the first fragment request; Auto remains
    // an explicit viewer choice, never a recovery shortcut.
    const highest = pickHighestHlsLevelIndex(hls.levels);
    assignedLevel = highest;
    hls.currentLevel = highest;
  });

  hls.on(Hls.Events.FRAG_BUFFERED, (_event, data) => {
    const fragment = data?.frag;
    if (
      !fragment ||
      fragment.type !== "main" ||
      typeof fragment.sn !== "number"
    ) {
      return;
    }
    if (userMovedQuality() || assignedLevel === null) {
      return;
    }
    ensurePlaylistPrefetch();
    if (Date.now() < upgradeBlockedUntil) {
      return;
    }
    if (
      typeof fragment.level === "number" &&
      fragment.level >= 0 &&
      fragment.level !== assignedLevel
    ) {
      return;
    }
    const higher = pickNextHigherHlsLevelIndex(hls.levels, assignedLevel);
    if (higher === null) {
      climbTarget = null;
      return;
    }
    const loadMs = fragmentLoadMilliseconds(fragment);
    const durationSec = fragment.duration;
    if (loadMs === null || typeof durationSec !== "number") {
      return;
    }
    const loadedBytes =
      typeof fragment.stats?.loaded === "number" && fragment.stats.loaded > 0
        ? fragment.stats.loaded
        : null;
    const current = hls.levels[assignedLevel];
    const next = hls.levels[higher];
    const predicted = predictNextRungLoadSeconds({
      loadMs,
      loadedBytes,
      durationSec,
      currentHeight: current ? inferHeightFromLevel(current) : 0,
      nextHeight: next ? inferHeightFromLevel(next) : 0,
      nextBitrate: levelBitrate(next),
    });
    if (
      predicted === null ||
      predicted >= durationSec * UPGRADE_MAX_LOAD_RATIO
    ) {
      climbTarget = null;
      return;
    }
    climbTarget = { index: higher, predictedSec: predicted, durationSec };
    beginPlaylistPrefetch(higher);
    tryCommitClimb();
  });

  hls.on(Hls.Events.FRAG_LOADING, (_event, data) => {
    rememberInflight(data?.frag);
  });

  hls.on(Hls.Events.FRAG_LOADED, (_event, data) => {
    networkRetries = 0;
    mediaRetries = 0;
    inflightMain = null;

    if (!tightenedLoading) {
      tightenedLoading = true;
      applyPlayingFragLoadBudget(hls.config);
    }

    const fragment = data?.frag;
    if (
      !fragment ||
      fragment.type !== "main" ||
      typeof fragment.sn !== "number" ||
      userMovedQuality() ||
      assignedLevel === null ||
      (typeof fragment.level === "number" &&
        fragment.level >= 0 &&
        fragment.level !== assignedLevel)
    ) {
      return;
    }

    const loadMs = fragmentLoadMilliseconds(fragment);
    const durationSec = fragment.duration;
    if (
      loadMs === null ||
      typeof durationSec !== "number" ||
      durationSec <= 0 ||
      loadMs <= durationSec * 1000 * SLOW_LOAD_RATIO
    ) {
      return;
    }

    const ahead = bufferedAheadSeconds(hls.media);
    const overRealtime = loadMs > durationSec * 1000;
    const stepDown =
      !hls.media ||
      ahead < 8 ||
      (overRealtime && ahead < SLOW_STEPDOWN_MAX_BUFFER_SECONDS);
    if (!stepDown) {
      return;
    }

    applyLowerLevel(false);
  });

  hls.on(Hls.Events.ERROR, (_event, detail) => {
    if (isRecoverableScrapeHlsStall(detail)) {
      const now = Date.now();
      if (now - manifestLoadedAt < STALL_RECOVERY_STARTUP_GRACE_MS) {
        return;
      }

      if (now - lastStallRecoveryAt < STALL_RECOVERY_COOLDOWN_MS) {
        return;
      }

      lastStallRecoveryAt = now;
      if (applyLowerLevel(true)) {
        return;
      }

      hls.startLoad(resumeLoadPosition(hls));
      return;
    }

    if (!detail.fatal) {
      return;
    }

    const media = hls.media;
    const action = decideScrapeHlsFatalRecovery({
      midstream: isScrapeHlsMidstream(media),
      unrecoverable: isUnrecoverableScrapeHlsError(detail),
      errorType: detail.type,
      networkRetries,
      mediaRetries,
      budget: scrapeHlsRecoveryBudget(bufferedAheadSeconds(media)),
    });

    if (action === "recover-network") {
      networkRetries += 1;
      if (networkRetries > 1) {
        downshiftOnError();
      }
      markHlsErrorNonFatal(detail);
      hls.startLoad(resumeLoadPosition(hls));
      return;
    }

    if (action === "recover-media") {
      mediaRetries += 1;
      downshiftOnError();
      markHlsErrorNonFatal(detail);
      hls.recoverMediaError();
      return;
    }

    if (action === "fail-fast") {
      return;
    }

    options?.onRecoveryExhausted?.(detail);
  });
};

const ENGLISH_AUDIO_CODES = new Set(["en", "eng", "english"]);

/** True when no spoken language was declared, or the declared one is English. */
export const scrapePlaybackPrefersEnglishAudio = (
  ...langs: Array<string | null | undefined>
): boolean => {
  for (const lang of langs) {
    const code = lang?.trim().toLowerCase() ?? "";
    if (!code) continue;
    return ENGLISH_AUDIO_CODES.has(code);
  }
  return true;
};

/** HLS masters may mark a non-English audio group as the default. */
export const preferBingrEnglishAudio = (hls: Hls): void => {
  const selectEnglish = () => {
    if (hls.audioTracks.length <= 1) return;
    if (
      hls.audioTracks.some((track) => (track.url ?? "").includes("nf_audio="))
    ) {
      return;
    }
    const english = hls.audioTracks.findIndex(
      (track) => /^en/i.test(track.lang ?? "") || /english/i.test(track.name),
    );
    // Leave hls.js's default selection intact when English is unavailable.
    if (english >= 0 && hls.audioTrack !== english) hls.audioTrack = english;
  };
  hls.on(Hls.Events.MANIFEST_PARSED, selectEnglish);
  hls.on(Hls.Events.LEVEL_SWITCHED, selectEnglish);
  hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, selectEnglish);
};
