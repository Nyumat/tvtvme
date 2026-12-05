"use client";

import { prefetchTrailerStream } from "@/hooks/use-imdb-trailer-stream";
import type { CardPreviewSource } from "@/lib/catalog-card-presentation";
import { loadYouTubeIframeApi } from "@/lib/youtube/iframe-api";
import { useEffect, useRef, type RefObject } from "react";

const PREFETCH_ROOT_MARGIN = "0px";
const PREFETCH_DWELL_MS = 500;

const sourceKeyOf = (source: CardPreviewSource | undefined): string | null => {
  if (!source) return null;
  if (source.kind === "youtube") {
    return source.youtubeKey ? `yt:${source.youtubeKey}` : null;
  }
  if (source.imdbId) return `tt:${source.imdbId}`;
  if (source.tmdbId && source.mediaType) {
    return `tmdb:${source.mediaType}:${source.tmdbId}`;
  }
  return null;
};

/** Warms a card's trailer once it is visible on screen. */
export const useTrailerPrefetch = (
  ref: RefObject<HTMLElement | null>,
  source: CardPreviewSource | undefined,
  enabled: boolean,
): void => {
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const sourceKey = sourceKeyOf(source);

  useEffect(() => {
    if (!enabled || !sourceKey) {
      return;
    }
    const element = ref.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      return;
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancel: (() => void) | null = null;
    const stop = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      cancel?.();
      cancel = null;
    };
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) {
          stop();
          return;
        }
        if (timer !== null || cancel !== null) return;
        timer = setTimeout(() => {
          timer = null;
          if (document.hidden || !navigator.onLine) return;
          const current = sourceRef.current;
          if (current?.kind === "stream") {
            cancel = prefetchTrailerStream(current);
          } else if (current?.kind === "youtube") {
            const connection = (
              navigator as Navigator & {
                connection?: { saveData?: boolean; effectiveType?: string };
              }
            ).connection;
            if (
              connection?.saveData ||
              /^(slow-2g|2g|3g)$/.test(connection?.effectiveType ?? "")
            )
              return;
            void loadYouTubeIframeApi().catch(() => undefined);
          }
        }, PREFETCH_DWELL_MS);
      },
      { rootMargin: PREFETCH_ROOT_MARGIN },
    );

    observer.observe(element);
    return () => {
      observer.disconnect();
      stop();
    };
  }, [enabled, sourceKey, ref]);
};
