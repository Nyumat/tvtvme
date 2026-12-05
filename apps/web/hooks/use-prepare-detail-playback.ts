"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";

import {
  useFeatureFlags,
  useFeatureFlagsReady,
} from "@/components/providers/feature-flags-provider";
import { useLocalTvWatchCoords } from "@/hooks/use-local-tv-watch-coords";
import {
  prepareDetailPlayback,
  type DetailPlayIntent,
} from "@/lib/playback/prepare-detail-playback";
import { hasTvAutoplayEligibility } from "@/lib/tv-watch-target";

/**
 * Play-button handlers for surfaces that navigate to a detail page before
 * playing: hover/focus resolves the target, press commits the lookup.
 */
export function usePrepareDetailPlayback() {
  const flags = useFeatureFlags();
  const flagsReady = useFeatureFlagsReady();
  const queryClient = useQueryClient();

  const prepare = useCallback(
    (intent: DetailPlayIntent, commit: boolean) => {
      if (!flagsReady) return;
      prepareDetailPlayback(intent, { flags, queryClient, commit });
    },
    [flags, flagsReady, queryClient],
  );

  const playIntentHandlers = useCallback(
    (intent: DetailPlayIntent) => ({
      onPointerEnter: () => prepare(intent, false),
      onFocus: () => prepare(intent, false),
      onPointerDown: () => prepare(intent, true),
    }),
    [prepare],
  );

  return { prepare, playIntentHandlers };
}

/**
 * The intent a show-level Play sends, and whether the destination will
 * actually autoplay it. TV without progress lands on the episode list, so
 * callers should offer Info instead of a Play that only navigates.
 */
export function useDetailPlayIntent({
  href,
  mediaType,
  contentId,
}: Omit<DetailPlayIntent, "localCoords">): {
  intent: DetailPlayIntent;
  canPlay: boolean;
} {
  const localCoords = useLocalTvWatchCoords(mediaType === "tv" ? contentId : 0);
  const intent = useMemo(
    (): DetailPlayIntent => ({
      href,
      mediaType,
      contentId,
      localCoords: mediaType === "tv" ? localCoords : null,
    }),
    [contentId, href, localCoords, mediaType],
  );
  const canPlay =
    href.startsWith("/") &&
    (mediaType === "movie" ||
      hasTvAutoplayEligibility(null, intent.localCoords));

  return { intent, canPlay };
}
