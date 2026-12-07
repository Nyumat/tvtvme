import { prefetchDirectPlayback } from "@/lib/direct/prefetch-playback";
import { prefetchDirectPlaybackPlayer } from "@/lib/direct/prefetch-playback-player";
import { mergeDirectStreams } from "@/lib/direct/merge-direct-streams";
import {
  subscribeProgressiveDirectStreams,
  type ProgressiveDirectStreamCallbacks,
} from "@/lib/direct/progressive-streams";
import type { ProgressiveDirectStreamRequest } from "@/lib/direct/progressive-streams-request";
import type { DirectStream, DirectStreamsResponse } from "@tvtvme/playback";
import {
  pickBestDirectMovieStream,
  rankDirectMovieStreams,
} from "@calluspirates/shared";

type DiscoveryListener = ProgressiveDirectStreamCallbacks;

type CacheEntry = {
  ranked: DirectStream[];
  message?: string;
  listeners: Set<DiscoveryListener>;
  mounts: number;
  closeUpstream?: () => void;
  cancelWarm?: () => void;
  releaseTimer?: ReturnType<typeof setTimeout>;
};

const cache = new Map<string, CacheEntry>();
const HANDOFF_TTL_MS = 20_000;
const MAX_IDLE_ENTRIES = 4;

function dispose(mediaKey: string, entry: CacheEntry): void {
  clearTimeout(entry.releaseTimer);
  entry.closeUpstream?.();
  entry.cancelWarm?.();
  if (cache.get(mediaKey) === entry) cache.delete(mediaKey);
}

export function buildDirectMediaKey(
  request: ProgressiveDirectStreamRequest,
): string {
  if (request.mediaType === "movie") {
    return `movie:${request.tmdbId}`;
  }
  return `tv:${request.tmdbId}:s${request.season}:e${request.episode}`;
}

export function peekCachedDirectStreams(mediaKey: string): {
  ranked: DirectStream[];
  message?: string;
} | null {
  const entry = cache.get(mediaKey);
  if (!entry || entry.ranked.length === 0) {
    return null;
  }
  return { ranked: entry.ranked, message: entry.message };
}

export function isDirectStreamDiscoveryActive(mediaKey: string): boolean {
  const entry = cache.get(mediaKey);
  return Boolean(entry?.closeUpstream);
}

function prefetchBestStream(streams: DirectStream[]): (() => void) | undefined {
  const ranked = rankDirectMovieStreams(streams);
  const best = pickBestDirectMovieStream(ranked);
  if (!best) {
    return;
  }
  prefetchDirectPlaybackPlayer();
  return prefetchDirectPlayback(best);
}

function notify(
  entry: CacheEntry,
  emit: (listener: DiscoveryListener) => void,
): void {
  for (const listener of [...entry.listeners]) {
    emit(listener);
  }
}

function release(
  mediaKey: string,
  entry: CacheEntry,
  listener: DiscoveryListener,
): void {
  entry.listeners.delete(listener);
  if (
    entry.listeners.size > 0 ||
    entry.mounts > 0 ||
    cache.get(mediaKey) !== entry ||
    entry.releaseTimer
  )
    return;
  // Keep discovery and its warm media alive across the prefetch -> Play handoff.
  // Idle entries have a short lifetime because stream URLs can expire.
  entry.releaseTimer = setTimeout(
    () => dispose(mediaKey, entry),
    HANDOFF_TTL_MS,
  );
  const idle = [...cache].filter(
    ([, value]) => value.listeners.size === 0 && value.mounts === 0,
  );
  for (const [key, value] of idle.slice(
    0,
    Math.max(0, idle.length - MAX_IDLE_ENTRIES),
  )) {
    dispose(key, value);
  }
}

export function subscribeDirectStreamDiscovery(
  request: ProgressiveDirectStreamRequest,
  callbacks: DiscoveryListener,
): () => void {
  const mediaKey = buildDirectMediaKey(request);
  if (request.fresh) {
    const existing = cache.get(mediaKey);
    if (existing) dispose(mediaKey, existing);
  }

  let entry = cache.get(mediaKey);
  if (!entry) {
    entry = {
      ranked: [],
      listeners: new Set([callbacks]),
      mounts: 0,
    };
    cache.set(mediaKey, entry);
    const current = entry;
    current.closeUpstream = subscribeProgressiveDirectStreams(request, {
      onStatus: (event) => {
        if (cache.get(mediaKey) !== current) return;
        notify(current, (listener) => listener.onStatus?.(event));
      },
      onStreams: (event) => {
        if (cache.get(mediaKey) !== current) return;
        current.ranked = rankDirectMovieStreams(
          mergeDirectStreams(current.ranked, event.streams),
        );
        current.cancelWarm = prefetchBestStream(current.ranked);
        notify(current, (listener) =>
          listener.onStreams?.({
            ...event,
            streams: current.ranked,
          }),
        );
      },
      onDone: (payload) => {
        if (cache.get(mediaKey) !== current) return;
        current.ranked = rankDirectMovieStreams(
          mergeDirectStreams(current.ranked, payload.streams),
        );
        current.message = payload.message;
        current.closeUpstream = undefined;
        current.cancelWarm = prefetchBestStream(current.ranked);
        const donePayload: DirectStreamsResponse = {
          streams: current.ranked,
          ...(current.message ? { message: current.message } : {}),
        };
        notify(current, (listener) => listener.onDone(donePayload));
        if (current.ranked.length === 0) {
          if (cache.get(mediaKey) === current) dispose(mediaKey, current);
        }
      },
      onError: (message) => {
        if (cache.get(mediaKey) !== current) return;
        current.closeUpstream = undefined;
        notify(current, (listener) => listener.onError(message));
        if (current.ranked.length === 0) {
          if (cache.get(mediaKey) === current) dispose(mediaKey, current);
        }
      },
    });
    return () => release(mediaKey, current, callbacks);
  }

  clearTimeout(entry.releaseTimer);
  entry.releaseTimer = undefined;
  entry.listeners.add(callbacks);
  if (entry.ranked.length > 0) {
    callbacks.onStreams?.({
      streams: entry.ranked,
      partial: Boolean(entry.closeUpstream),
    });
    if (!entry.closeUpstream) {
      callbacks.onDone({
        streams: entry.ranked,
        ...(entry.message ? { message: entry.message } : {}),
      });
    }
  }

  return () => release(mediaKey, entry, callbacks);
}

export function prefetchDirectStreamDiscovery(
  request: ProgressiveDirectStreamRequest,
): () => void {
  if (request.mediaType === "tv") {
    if (request.season < 1 || request.episode < 1) {
      return () => undefined;
    }
  }
  const mediaKey = buildDirectMediaKey(request);
  const stop = subscribeDirectStreamDiscovery(request, {
    onDone: () => undefined,
    onError: () => undefined,
  });
  const mounted = cache.get(mediaKey);
  if (mounted) mounted.mounts += 1;
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    if (mounted && mounted.mounts > 0) mounted.mounts -= 1;
    stop();
  };
}
