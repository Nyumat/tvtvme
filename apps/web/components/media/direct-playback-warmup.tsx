"use client";

import { useCallback, useState } from "react";

import { usePlayerEngine } from "@/hooks/use-movi-preview";
import { notifyPlaybackPrefetchIntent } from "@/lib/player/prefetch-policy";

import { useFeatureFlags } from "@/components/providers/feature-flags-provider";
import { prefetchDirectPlayerModules } from "@/lib/direct/prefetch-playback-player";
import { loadMoviPlayer, MOVI_PLAYER_SCRIPT } from "@/lib/player/load-player";
import { usePlaybackModeStore } from "@/lib/stores/playback-mode-store";
import { isScrapeServer } from "@/lib/stores/server-store";

const PLAYER_SERVICE_WORKER = "/player-sw.js";

export const DETAIL_PAGE_PATTERN = /^\/(movies|tvshows|anime)\/[^/]+/;

type WarmDirectPlaybackOptions = {
  usesDirectPlayback?: boolean;
  warmMovi?: boolean;
};

export function warmDirectPlaybackOnPlayIntent(
  options: WarmDirectPlaybackOptions = {},
): void {
  if (typeof window === "undefined") {
    return;
  }

  notifyPlaybackPrefetchIntent();
  prefetchDirectPlayerModules();

  if ("serviceWorker" in navigator) {
    void navigator.serviceWorker
      .register(PLAYER_SERVICE_WORKER)
      .catch(() => undefined);
  }

  if (options.usesDirectPlayback && options.warmMovi) {
    void loadMoviPlayer().catch(() => undefined);
  }
}

export function usePlayIntentDirectPlaybackWarmup() {
  const { isMovi } = usePlayerEngine();
  const selectedServer = usePlaybackModeStore((state) => state.selectedServer);
  const { directScrapeProviderAvailable } = useFeatureFlags();
  const [shouldPreloadMovi, setShouldPreloadMovi] = useState(false);

  const usesDirectPlayback =
    directScrapeProviderAvailable && isScrapeServer(selectedServer);

  const warmPlayback = useCallback(() => {
    warmDirectPlaybackOnPlayIntent({ usesDirectPlayback, warmMovi: isMovi });
    if (usesDirectPlayback && isMovi) {
      setShouldPreloadMovi(true);
    }
  }, [isMovi, usesDirectPlayback]);

  const preloadLink =
    shouldPreloadMovi && usesDirectPlayback && isMovi ? (
      <link rel="modulepreload" href={MOVI_PLAYER_SCRIPT} />
    ) : null;

  return { warmPlayback, preloadLink };
}
