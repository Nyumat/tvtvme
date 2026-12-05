import { engineSourceUrl, selectInitialEngine } from "@tvtvme/playback";
import type { DirectStream } from "@tvtvme/playback";
import { loadMoviPlayer } from "@/lib/player/load-player";
import { prefetchMoviMediaBytes } from "@/lib/player/prefetch-player-media";
import { readBoundedBody } from "@/lib/http/read-bounded-body";
import { canPrefetchPlayback } from "@/lib/player/prefetch-policy";
import { anyAbortSignal } from "@/lib/scrape/abort";

import { DEFAULT_EXPERIENCE_DEFAULTS } from "@/lib/flags/experience-defaults";

const DIRECT_PREFETCH_BYTES = 64 * 1024;
const MAX_PREFETCH_ENTRIES = 16;
const PREFETCH_TTL_MS = 20_000;
const prefetched = new Map<string, number>();
let activePrefetch: { url: string; controller: AbortController } | null = null;

export function prefetchDirectPlayback(
  stream: DirectStream,
): (() => void) | undefined {
  if (typeof window === "undefined" || !canPrefetchPlayback()) return;
  const engine = selectInitialEngine(stream, {
    userPlayerEngine: DEFAULT_EXPERIENCE_DEFAULTS.playerEngine,
  });
  if (!engine) return;
  if (engine === "movi") {
    void loadMoviPlayer().catch(() => undefined);
    return prefetchMoviMediaBytes(engineSourceUrl(stream, engine));
  }
  const sourceUrl = engineSourceUrl(stream, engine);
  if (activePrefetch?.url !== sourceUrl) {
    activePrefetch?.controller.abort();
    activePrefetch = null;
  }
  const now = Date.now();
  for (const [url, expiry] of prefetched)
    if (expiry <= now) prefetched.delete(url);
  if (prefetched.has(sourceUrl)) return;
  if (activePrefetch?.url === sourceUrl) {
    const controller = activePrefetch.controller;
    return () => controller.abort();
  }
  const controller = new AbortController();
  activePrefetch = { url: sourceUrl, controller };
  const signal = anyAbortSignal(controller.signal, AbortSignal.timeout(10_000));
  void fetch(sourceUrl, {
    headers:
      engine === "vidstack-direct"
        ? { Range: `bytes=0-${DIRECT_PREFETCH_BYTES - 1}` }
        : { Accept: "application/vnd.apple.mpegurl" },
    signal,
  })
    .then(async (response) => {
      if (!response.ok) {
        await response.body?.cancel();
        return;
      }
      await readBoundedBody(
        response,
        engine === "vidstack-direct" ? DIRECT_PREFETCH_BYTES : 512_000,
        true,
      );
      if (signal.aborted) return;
      while (prefetched.size >= MAX_PREFETCH_ENTRIES) {
        const oldest = prefetched.keys().next().value;
        if (oldest === undefined) break;
        prefetched.delete(oldest);
      }
      prefetched.set(sourceUrl, Date.now() + PREFETCH_TTL_MS);
    })
    .catch(() => undefined)
    .finally(() => {
      if (activePrefetch?.controller === controller) activePrefetch = null;
    });
  return () => controller.abort();
}
