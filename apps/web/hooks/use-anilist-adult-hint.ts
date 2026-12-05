"use client";

import { useEffect } from "react";

import { requiresAdultAniListContent } from "@/lib/anilist-shared";
import { useEpisodeStore } from "@/lib/stores/episode-store";

type AniListAdultHintResponse = {
  errors?: unknown[];
  data?: {
    Media?: {
      isAdult?: boolean | null;
      genres?: string[] | null;
    };
  };
};

// De-dupe AniList hint requests per id across mounts/effects. Concurrent mounts
// share one in-flight promise, and a resolved result is cached for the session.
const adultHintCache = new Map<number, Promise<boolean>>();

function loadAniListAdultHint(anilistId: number): Promise<boolean> {
  const existing = adultHintCache.get(anilistId);
  if (existing) {
    return existing;
  }

  const request = (async () => {
    try {
      const response = await fetch("https://graphql.anilist.co", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: `query { Media(id: ${anilistId}) { isAdult genres } }`,
        }),
      });
      if (!response.ok) {
        throw new Error(`AniList adult hint failed: ${response.status}`);
      }

      const payload = (await response.json()) as AniListAdultHintResponse;
      const media = payload.data?.Media;
      if (
        payload.errors?.length ||
        typeof media?.isAdult !== "boolean" ||
        !Array.isArray(media.genres)
      ) {
        throw new Error("AniList adult hint response is incomplete");
      }
      const genres = media.genres.filter(
        (genre): genre is string =>
          typeof genre === "string" && genre.length > 0,
      );
      return media?.isAdult === true || requiresAdultAniListContent(genres);
    } catch {
      // Don't cache transient failures — allow a later mount to retry.
      adultHintCache.delete(anilistId);
      return false;
    }
  })();

  adultHintCache.set(anilistId, request);
  return request;
}

/**
 * TMDB detail pages often omit the adult flag for hentai OVAs. When we already
 * know the AniList id, ask AniList so adult provider gating is correct before
 * episode coords resolve.
 */
export function useAnilistAdultHint(
  anilistId: number | null | undefined,
  tmdbMarkedAdult: boolean,
  mediaType?: "tv" | "movie",
) {
  const setDefaultAnilistId = useEpisodeStore(
    (state) => state.setDefaultAnilistId,
  );

  useEffect(() => {
    if (
      mediaType !== "tv" ||
      tmdbMarkedAdult ||
      typeof anilistId !== "number" ||
      !Number.isInteger(anilistId) ||
      anilistId <= 0
    ) {
      return;
    }

    let cancelled = false;

    void loadAniListAdultHint(anilistId).then((isAdult) => {
      if (cancelled || !isAdult) {
        return;
      }
      setDefaultAnilistId(anilistId, true);
    });

    return () => {
      cancelled = true;
    };
  }, [anilistId, mediaType, setDefaultAnilistId, tmdbMarkedAdult]);
}
