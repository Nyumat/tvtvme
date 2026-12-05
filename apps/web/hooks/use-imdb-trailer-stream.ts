"use client";

import type { CardPreviewSource } from "@/lib/catalog-card-presentation";
import { useCallback, useEffect, useRef, useState } from "react";

export type ImdbTrailerStreamStatus = "idle" | "loading" | "ready" | "error";

export interface UseImdbTrailerStreamResult {
  mp4Url: string | null;
  hlsUrl: string | null;
  status: ImdbTrailerStreamStatus;
  handleStreamError: () => void;
}

const MAX_STREAM_RETRIES = 2;
const STREAM_CACHE_TTL_MS = 120_000;
const INITIAL_STREAM_DELAY_MS = 2500;
const STREAM_IDLE_TIMEOUT_MS = 2000;
const PREFETCH_CONCURRENCY = 3;
const PREFETCH_QUEUE_MAX = 6;
const STREAM_CACHE_MAX_ENTRIES = 48;
const STREAM_FETCH_TIMEOUT_MS = 15_000;

type TrailerStreams = { mp4: string | null; hls: string | null };

type TrailerStreamCacheEntry = {
  expiresAt: number;
  promise: Promise<TrailerStreams>;
  controller: AbortController;
  holders: number;
  settled: boolean;
};

const streamCache = new Map<string, TrailerStreamCacheEntry>();

const isStreamSource = (
  source: CardPreviewSource | undefined,
): source is CardPreviewSource &
  ({ imdbId: string } | { tmdbId: number; mediaType: "movie" | "tv" }) =>
  Boolean(
    source &&
      source.kind === "stream" &&
      (source.imdbId?.startsWith("tt") ||
        (source.tmdbId && source.tmdbId > 0 && source.mediaType)),
  );

const buildStreamCacheKey = (
  source: CardPreviewSource &
    ({ imdbId: string } | { tmdbId: number; mediaType: "movie" | "tv" }),
): string => source.imdbId ?? `${source.mediaType}:${source.tmdbId}`;

const buildStreamQuery = (
  source: CardPreviewSource &
    ({ imdbId: string } | { tmdbId: number; mediaType: "movie" | "tv" }),
): string => {
  if (source.imdbId) {
    return `imdbId=${encodeURIComponent(source.imdbId)}`;
  }
  return `tmdbId=${encodeURIComponent(String(source.tmdbId))}&mediaType=${encodeURIComponent(
    source.mediaType as string,
  )}`;
};

const parseBody = (
  body: unknown,
): { mp4: string | null; hls: string | null } => {
  if (!body || typeof body !== "object") {
    return { mp4: null, hls: null };
  }
  const o = body as { url?: unknown; hlsUrl?: unknown };
  const mp4 = typeof o.url === "string" && o.url.length > 0 ? o.url : null;
  const hls =
    typeof o.hlsUrl === "string" && o.hlsUrl.length > 0 ? o.hlsUrl : null;
  return { mp4, hls };
};

const fetchTrailerStreams = async (
  source: CardPreviewSource &
    ({ imdbId: string } | { tmdbId: number; mediaType: "movie" | "tv" }),
  signal: AbortSignal,
): Promise<TrailerStreams> => {
  const res = await fetch(`/api/trailers/imdb?${buildStreamQuery(source)}`, {
    cache: "no-store",
    signal,
  });
  const body: unknown = await res.json().catch(() => null);
  const streams = parseBody(body);
  if (!res.ok || (!streams.mp4 && !streams.hls)) {
    throw new Error("Trailer stream unavailable");
  }
  return streams;
};

const getTrailerStreams = (
  source: CardPreviewSource &
    ({ imdbId: string } | { tmdbId: number; mediaType: "movie" | "tv" }),
  signal?: AbortSignal,
): Promise<TrailerStreams> => {
  if (signal?.aborted)
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  const key = buildStreamCacheKey(source);
  let entry = streamCache.get(key);
  const now = Date.now();
  for (const [cacheKey, cached] of streamCache) {
    if (cached.settled && cached.expiresAt <= now) streamCache.delete(cacheKey);
  }
  if (!entry || entry.controller.signal.aborted || entry.expiresAt <= now) {
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      STREAM_FETCH_TIMEOUT_MS,
    );
    const next: TrailerStreamCacheEntry = {
      controller,
      expiresAt: now + STREAM_FETCH_TIMEOUT_MS,
      holders: 0,
      settled: false,
      promise: Promise.resolve({ mp4: null, hls: null }),
    };
    next.promise = fetchTrailerStreams(source, controller.signal)
      .then((streams) => {
        next.expiresAt = Date.now() + STREAM_CACHE_TTL_MS;
        return streams;
      })
      .catch((error: unknown) => {
        if (streamCache.get(key) === next) streamCache.delete(key);
        throw error;
      })
      .finally(() => {
        next.settled = true;
        clearTimeout(timeout);
      });
    streamCache.set(key, next);
    entry = next;
    for (const [cacheKey, cached] of streamCache) {
      if (streamCache.size <= STREAM_CACHE_MAX_ENTRIES) break;
      if (cached.settled) streamCache.delete(cacheKey);
    }
  }
  const joined = entry;
  joined.holders += 1;
  return new Promise((resolve, reject) => {
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      signal?.removeEventListener("abort", abort);
      joined.holders -= 1;
      if (joined.holders === 0 && !joined.settled) {
        joined.controller.abort();
        if (streamCache.get(key) === joined) streamCache.delete(key);
      }
    };
    const abort = () => {
      release();
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", abort, { once: true });
    joined.promise.then(
      (streams) => {
        resolve(streams);
        release();
      },
      (error: unknown) => {
        reject(error);
        release();
      },
    );
  });
};

const prefetchQueue: Array<() => void> = [];
const queuedKeys = new Set<string>();
let activePrefetches = 0;

const drainPrefetchQueue = () => {
  while (activePrefetches < PREFETCH_CONCURRENCY && prefetchQueue.length > 0) {
    const next = prefetchQueue.shift();
    if (!next) return;
    activePrefetches += 1;
    next();
  }
};

const isFreshlyCached = (key: string): boolean => {
  const cached = streamCache.get(key);
  return Boolean(cached && cached.expiresAt > Date.now());
};

export const prefetchTrailerStream = (
  source: CardPreviewSource | undefined,
): (() => void) => {
  const noop = () => {
    /* SSR / non-stream sources */
  };
  if (typeof window === "undefined" || !isStreamSource(source)) {
    return noop;
  }

  const connection = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  if (
    connection?.saveData ||
    connection?.effectiveType === "slow-2g" ||
    connection?.effectiveType === "2g" ||
    connection?.effectiveType === "3g" ||
    document.hidden
  ) {
    return noop;
  }

  const key = buildStreamCacheKey(source);
  if (
    isFreshlyCached(key) ||
    queuedKeys.has(key) ||
    prefetchQueue.length >= PREFETCH_QUEUE_MAX
  ) {
    return noop;
  }
  const controller = new AbortController();
  queuedKeys.add(key);
  const task = () => {
    queuedKeys.delete(key);
    getTrailerStreams(source, controller.signal)
      .catch(() => undefined)
      .finally(() => {
        activePrefetches -= 1;
        drainPrefetchQueue();
      });
  };
  prefetchQueue.push(task);
  drainPrefetchQueue();
  return () => {
    const index = prefetchQueue.indexOf(task);
    if (index >= 0) {
      prefetchQueue.splice(index, 1);
      queuedKeys.delete(key);
    }
    controller.abort();
  };
};

export const useImdbTrailerStream = (
  source: CardPreviewSource | undefined,
  enabled: boolean,
  options?: { initialStreamDelayMs?: number },
): UseImdbTrailerStreamResult => {
  const [mp4Url, setMp4Url] = useState<string | null>(null);
  const [hlsUrl, setHlsUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<ImdbTrailerStreamStatus>("idle");
  const retryCountRef = useRef(0);
  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const loadingRef = useRef(false);
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const eligible = isStreamSource(source);
  const sourceKey = eligible ? buildStreamCacheKey(source) : null;
  const initialStreamDelayMs =
    options?.initialStreamDelayMs ?? INITIAL_STREAM_DELAY_MS;

  const loadStreams = useCallback(async (options?: { isRetry?: boolean }) => {
    const current = sourceRef.current;
    if (!isStreamSource(current)) {
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;

    if (!options?.isRetry) {
      retryCountRef.current = 0;
    }

    setStatus("loading");
    setMp4Url(null);
    setHlsUrl(null);
    loadingRef.current = true;

    try {
      if (options?.isRetry) streamCache.delete(buildStreamCacheKey(current));
      const streams = await getTrailerStreams(current, controller.signal);

      if (controller.signal.aborted || requestId !== requestIdRef.current) {
        return;
      }

      setMp4Url(streams.mp4);
      setHlsUrl(streams.hls);
      setStatus("ready");
    } catch (e) {
      if (controller.signal.aborted || requestId !== requestIdRef.current) {
        return;
      }
      if (e instanceof DOMException && e.name === "AbortError") {
        return;
      }
      setMp4Url(null);
      setHlsUrl(null);
      setStatus("error");
    } finally {
      if (requestId === requestIdRef.current) {
        loadingRef.current = false;
      }
    }
  }, []);

  const handleStreamError = useCallback(() => {
    if (!isStreamSource(sourceRef.current) || !enabled || loadingRef.current) {
      return;
    }
    if (retryCountRef.current >= MAX_STREAM_RETRIES) {
      return;
    }
    retryCountRef.current += 1;
    void loadStreams({ isRetry: true });
  }, [enabled, loadStreams]);

  useEffect(() => {
    if (!enabled || !eligible) {
      abortRef.current?.abort();
      abortRef.current = null;
      requestIdRef.current += 1;
      setMp4Url(null);
      setHlsUrl(null);
      setStatus("idle");
      retryCountRef.current = 0;
      return;
    }

    let startDelayId: number | null = null;
    let idleId: number | null = null;

    startDelayId = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === "function") {
        idleId = window.requestIdleCallback(
          () => {
            void loadStreams();
          },
          { timeout: STREAM_IDLE_TIMEOUT_MS },
        );
        return;
      }

      void loadStreams();
    }, initialStreamDelayMs);

    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
      requestIdRef.current += 1;
      if (startDelayId !== null) window.clearTimeout(startDelayId);
      if (idleId !== null && typeof window.cancelIdleCallback === "function") {
        window.cancelIdleCallback(idleId);
      }
    };
  }, [eligible, enabled, loadStreams, initialStreamDelayMs, sourceKey]);

  return { mp4Url, hlsUrl, status, handleStreamError };
};

export const resetImdbTrailerStreamCacheForTests = () => {
  for (const entry of streamCache.values()) entry.controller.abort();
  streamCache.clear();
  prefetchQueue.length = 0;
  queuedKeys.clear();
  activePrefetches = 0;
};
