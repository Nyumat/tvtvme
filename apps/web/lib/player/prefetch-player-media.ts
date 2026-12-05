import { resolveMoviMediaUrl } from "@/lib/player/load-player";
import { readBoundedBody } from "@/lib/http/read-bounded-body";
import { anyAbortSignal } from "@/lib/scrape/abort";
import { canPrefetchPlayback } from "./prefetch-policy";

const MOVI_PREFETCH_BYTES = 2 * 1024 * 1024;
const MOVI_PREFETCH_TIMEOUT_MS = 10_000;
const PREFETCH_TTL_MS = 30_000;
const MAX_PREFETCH_ENTRIES = 16;
const prefetched = new Map<string, number>();
let activePrefetch: { url: string; controller: AbortController } | null = null;

/** Retain a complete first range in HTTP cache; cap ignored-Range downloads. */
export function prefetchMoviMediaBytes(src: string): (() => void) | undefined {
  if (typeof window === "undefined" || !src) return;
  const url = resolveMoviMediaUrl(src);
  if (activePrefetch?.url !== url) {
    activePrefetch?.controller.abort();
    activePrefetch = null;
  }
  if (!canPrefetchPlayback()) return;
  const now = Date.now();
  for (const [key, expiry] of prefetched)
    if (expiry <= now) prefetched.delete(key);
  if (prefetched.has(url)) return;
  if (activePrefetch?.url === url) {
    const controller = activePrefetch.controller;
    return () => controller.abort();
  }
  const controller = new AbortController();
  activePrefetch = { url, controller };
  const signal = anyAbortSignal(
    controller.signal,
    AbortSignal.timeout(MOVI_PREFETCH_TIMEOUT_MS),
  );
  void fetch(url, {
    method: "GET",
    headers: { Range: `bytes=0-${MOVI_PREFETCH_BYTES - 1}` },
    cache: "default",
    priority: "high",
    signal,
  })
    .then(async (response) => {
      if (!response.ok) {
        await response.body?.cancel();
        return;
      }
      await readBoundedBody(response, MOVI_PREFETCH_BYTES, true);
      if (signal.aborted) return;
      while (prefetched.size >= MAX_PREFETCH_ENTRIES) {
        const oldest = prefetched.keys().next().value;
        if (oldest === undefined) break;
        prefetched.delete(oldest);
      }
      prefetched.set(url, Date.now() + PREFETCH_TTL_MS);
    })
    .catch(() => undefined)
    .finally(() => {
      if (activePrefetch?.controller === controller) activePrefetch = null;
    });
  return () => controller.abort();
}
