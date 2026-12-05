import "server-only";

import type { StoredContentRef } from "@/lib/content/content-catalog";
import { resolveTmdbTvIdFromIdentity } from "@/lib/content/content-catalog";
import {
  resolveContentIdentity,
  resolveStoredContentCatalog,
} from "@/lib/server/resolve-content-identity";

const tvRef = (
  contentId: number,
  fields?: Partial<StoredContentRef>,
): StoredContentRef => ({
  mediaType: "tv",
  contentId,
  contentCatalog: fields?.contentCatalog ?? null,
  anilistId: fields?.anilistId ?? null,
  tmdbId: fields?.tmdbId ?? null,
});

/**
 * Resolve a TMDB tv id for watchlist `contentId` that may store an AniList id.
 * Returns null when the title is anime-only (no TMDB tv mapping).
 */
export async function resolveWatchlistTvTmdbId(
  contentId: number,
  fields?: Partial<StoredContentRef>,
): Promise<number | null> {
  const identity = await resolveContentIdentity(tvRef(contentId, fields));
  return resolveTmdbTvIdFromIdentity(identity);
}

export async function resolveTmdbTvRecommendationsId(
  ref: StoredContentRef,
): Promise<number | null> {
  const identity = await resolveContentIdentity(ref);
  if (identity.kind === "anime" && !identity.tmdbId) {
    return null;
  }
  return resolveTmdbTvIdFromIdentity(identity);
}

export { resolveContentIdentity, resolveStoredContentCatalog };
