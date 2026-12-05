"use client";

import {
  normalizeVidsrcProgressPayload,
  persistVidsrcProgressPayload,
  type NormalizedVidsrcProgress,
  VIDSRC_PROGRESS_STORAGE_KEY,
} from "@/lib/playback/vidsrc-progress-storage";
import { progressStorageKey } from "@/lib/playback/progress-storage";
import { isContinueWatchingDismissalActive } from "@/lib/playback/continue-watching-dismiss";
import { postWatchProgressIfSignedIn } from "@/lib/watchlist/post-watch-progress";
import { logger } from "@/lib/utils";
import { useEffect, useRef } from "react";
import { useSession } from "next-auth/react";

export { VIDSRC_PROGRESS_STORAGE_KEY };

const SYNC_INTERVAL_MS = 30_000;

/** Bind the existing VidSrc origin allowlist to the actual active embed window. */
export function trustedVidsrcProgressEntries(
  event: MessageEvent,
): NormalizedVidsrcProgress[] {
  if (
    !event.source ||
    !event.data ||
    typeof event.data !== "object" ||
    event.data.type !== "MEDIA_DATA"
  )
    return [];
  let origin: URL;
  try {
    origin = new URL(event.origin);
  } catch {
    return [];
  }
  if (
    origin.protocol !== "https:" ||
    origin.port ||
    origin.origin !== event.origin ||
    !(
      origin.hostname === "vidsrc.wtf" ||
      origin.hostname.endsWith(".vidsrc.wtf")
    )
  )
    return [];

  for (const frame of document.querySelectorAll<HTMLIFrameElement>(
    "[data-hero-playback] iframe",
  )) {
    if (frame.contentWindow !== event.source) continue;
    let url: URL;
    try {
      url = new URL(frame.src);
    } catch {
      continue;
    }
    if (url.origin !== origin.origin) continue;
    const match =
      /^\/[1-4]\/(movie|tv)\/([1-9]\d*)(?:\/([1-9]\d*)\/([1-9]\d*))?\/?$/.exec(
        url.pathname,
      );
    if (!match) continue;
    return normalizeVidsrcProgressPayload(event.data.data).filter(
      ({ key }) =>
        key.mediaType === match[1] &&
        key.contentId === Number(match[2]) &&
        (key.mediaType === "movie" ||
          (key.seasonNumber === Number(match[3]) &&
            key.episodeNumber === Number(match[4]))),
    );
  }
  return [];
}

/** Persist only the active embed's title/episode through the app's normalized ledger. */
export function useVidsrcProgress(): void {
  const { data: session } = useSession();
  const userId = session?.user?.id;
  const lastSyncedRef = useRef<{ key: string; at: number } | null>(null);

  useEffect(() => {
    lastSyncedRef.current = null;
    let active = true;
    const handleMessage = (event: MessageEvent) => {
      const entries = trustedVidsrcProgressEntries(event);
      for (const { key, watched, duration } of entries) {
        // Reuse the same validated ledger writer as native playback. Keep all
        // writes synchronous so guest progress survives pagehide immediately.
        if (isContinueWatchingDismissalActive(key.mediaType, key.contentId)) {
          continue;
        }
        persistVidsrcProgressPayload({
          id: String(key.contentId),
          type: key.mediaType,
          progress: { watched, duration },
          ...(key.mediaType === "tv"
            ? {
                last_season_watched: String(key.seasonNumber),
                last_episode_watched: String(key.episodeNumber),
              }
            : {}),
        });
        if (!userId) continue;
        const syncKey = progressStorageKey(key);
        const previous = lastSyncedRef.current;
        const now = Date.now();
        if (previous?.key === syncKey && now - previous.at < SYNC_INTERVAL_MS)
          continue;
        lastSyncedRef.current = { key: syncKey, at: now };
        void postWatchProgressIfSignedIn({
          ...key,
          watchedSeconds: watched,
          durationSeconds: duration,
        }).catch((error) => {
          if (active) lastSyncedRef.current = null;
          logger.error("Failed to sync VidSrc progress to watchlist", error);
        });
      }
    };
    window.addEventListener("message", handleMessage);
    return () => {
      active = false;
      window.removeEventListener("message", handleMessage);
    };
  }, [userId]);
}
