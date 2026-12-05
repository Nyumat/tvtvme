"use client";

import { readBoundedBody } from "@/lib/http/read-bounded-body";
import { anyAbortSignal } from "./abort";
import { extractHlsProbeTargets } from "./hls-probe-targets";
import { canPrefetchPlayback } from "@/lib/player/prefetch-policy";

const WARM_TIMEOUT_MS = 10_000;
const WARM_PLAYLIST_DEPTH = 3;
const WARM_URL_PREFIX = "/api/scrape/play/";
const WARM_TTL_MS = 20_000; // Shorter than the proxy's 30s playlist cache.
const MAX_WARM_ENTRIES = 16;
const WARM_PLAYLIST_BYTES = 512_000;
const WARM_ASSET_BYTES = 8 * 1024 * 1024;

const warmed = new Map<string, number>();
let activeWarm: { url: string; controller: AbortController } | null = null;

const safeWarmUrl = (url: string): string => {
  const parsed = new URL(url, window.location.origin);
  if (
    parsed.origin !== window.location.origin ||
    !parsed.pathname.startsWith(WARM_URL_PREFIX)
  ) {
    throw new Error("Prefetch requires a playback proxy URL");
  }
  return parsed.href;
};

/** Warm complete, bounded responses on Play intent; callers cancel stale titles. */
export const warmScrapePlaybackStart = (
  playUrl: string,
  streamKind?: "hls" | "dash" | "mp4",
): (() => void) | undefined => {
  if (typeof window === "undefined") return;
  if (activeWarm?.url !== playUrl) {
    activeWarm?.controller.abort();
    activeWarm = null;
  }
  if (
    !canPrefetchPlayback() ||
    (streamKind && streamKind !== "hls") ||
    !playUrl.startsWith(WARM_URL_PREFIX) ||
    /\.(?:mp4|mpd)(?:[?#]|$)/i.test(playUrl)
  )
    return;
  const now = Date.now();
  for (const [url, expiry] of warmed) if (expiry <= now) warmed.delete(url);
  if (warmed.has(playUrl)) return;
  if (activeWarm?.url === playUrl) {
    const controller = activeWarm.controller;
    return () => controller.abort();
  }

  const controller = new AbortController();
  activeWarm = { url: playUrl, controller };
  const signal = anyAbortSignal(
    controller.signal,
    AbortSignal.timeout(WARM_TIMEOUT_MS),
  );
  const warmPlaylist = async (url: string, depth: number): Promise<void> => {
    const response = await fetch(safeWarmUrl(url), {
      signal,
      cache: "default",
      priority: "high",
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("Playlist unavailable");
    }
    const body = new TextDecoder().decode(
      await readBoundedBody(response, WARM_PLAYLIST_BYTES, true),
    );
    const { childPlaylist, requiredAssets } = extractHlsProbeTargets(
      body,
      response.url || url,
    );
    if (childPlaylist) {
      if (depth === 0)
        throw new Error("Playlist nesting exceeds prefetch budget");
      await warmPlaylist(childPlaylist, depth - 1);
      return;
    }
    if (requiredAssets.length === 0 || requiredAssets.length > 3)
      throw new Error("Playlist exceeds prefetch budget");
    // Init and the first media segment share one deadline. Fetching them
    // together hides the init round trip behind the longer media download.
    await Promise.all(
      requiredAssets.map(async (asset) => {
        const assetResponse = await fetch(safeWarmUrl(asset), {
          signal,
          cache: "default",
          priority: "high",
        });
        if (!assetResponse.ok) {
          await assetResponse.body?.cancel();
          throw new Error("Media unavailable");
        }
        await readBoundedBody(assetResponse, WARM_ASSET_BYTES, true);
      }),
    );
  };
  void warmPlaylist(playUrl, WARM_PLAYLIST_DEPTH)
    .then(() => {
      if (signal.aborted) return;
      while (warmed.size >= MAX_WARM_ENTRIES) {
        const oldest = warmed.keys().next().value;
        if (oldest === undefined) break;
        warmed.delete(oldest);
      }
      warmed.set(playUrl, Date.now() + WARM_TTL_MS);
    })
    .catch(() => undefined)
    .finally(() => {
      if (activeWarm?.controller === controller) activeWarm = null;
    });
  return () => controller.abort();
};
