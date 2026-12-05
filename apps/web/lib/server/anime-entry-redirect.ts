import "server-only";

import {
  resolveCanonicalAnilistEntries,
  type CanonicalAnilistEntry,
} from "@/lib/anilist-canonical-entry";
import { buildAnilistTvDetailHref } from "@/lib/anilist-route-id";
import {
  normalizeFribbTmdbId,
  normalizeFribbTmdbShowId,
  type FribbMappingItem,
} from "@/lib/fribb-core";
import { readFile } from "node:fs/promises";
import path from "node:path";

export const ANIME_ENTRY_RESOLVED_HEADER = "x-anime-entry-resolved";

export type AnimeEntryRedirect = {
  href: string | null;
  /** True when a redirect decision is final. False leaves the layout to retry. */
  checked: boolean;
};

const BUNDLED_IDS_KEY = "__nyumatBundledFribbAnilistIds";

const hasBundledTmdbId = (item: FribbMappingItem): boolean => {
  if (normalizeFribbTmdbShowId(item.themoviedb_id)) return true;
  if (item.themoviedb_id && typeof item.themoviedb_id === "object") {
    return Boolean(normalizeFribbTmdbId(item.themoviedb_id.movie));
  }
  return false;
};

const loadBundledFribbAnilistIds = async (): Promise<Set<number> | null> => {
  try {
    const filePath = path.join(
      process.cwd(),
      "data/anime-mappings/anime-list-mini.json",
    );
    const data = JSON.parse(
      await readFile(filePath, "utf8"),
    ) as FribbMappingItem[];
    const ids = new Set<number>();
    if (!Array.isArray(data)) return null;
    for (const item of data) {
      if (typeof item?.anilist_id !== "number" || item.anilist_id <= 0)
        continue;
      if (hasBundledTmdbId(item)) ids.add(item.anilist_id);
    }
    return ids;
  } catch {
    return null;
  }
};

const bundledFribbAnilistIds = (): Promise<Set<number> | null> => {
  const store = globalThis as typeof globalThis & {
    [BUNDLED_IDS_KEY]?: Promise<Set<number> | null>;
  };
  store[BUNDLED_IDS_KEY] ??= loadBundledFribbAnilistIds().then((ids) => {
    if (!ids) {
      delete store[BUNDLED_IDS_KEY];
    }
    return ids;
  });
  return store[BUNDLED_IDS_KEY];
};

void bundledFribbAnilistIds();

export const decideAnimeEntryRedirect = (
  entryAnilistId: number,
  knownByBundledMap: boolean,
  canonical: CanonicalAnilistEntry | undefined,
): AnimeEntryRedirect => {
  if (knownByBundledMap) return { href: null, checked: true };
  if (!canonical) return { href: null, checked: false };
  if (canonical.rootAnilistId === entryAnilistId) {
    return { href: null, checked: true };
  }

  return {
    href: buildAnilistTvDetailHref(canonical.rootAnilistId, {
      season:
        canonical.entrySeasonNumber > 1
          ? canonical.entrySeasonNumber
          : undefined,
    }),
    checked: true,
  };
};

/**
 * Instant sequel redirect for `/anime/{id}`.
 * Bundled Fribb rows skip the network. Unmapped ids use the shared prequel cache.
 */
export const resolveAnimeEntryRedirect = async (
  entryAnilistId: number,
): Promise<AnimeEntryRedirect> => {
  if (!Number.isInteger(entryAnilistId) || entryAnilistId <= 0) {
    return { href: null, checked: true };
  }

  const known = await bundledFribbAnilistIds();
  if (!known) return { href: null, checked: false };
  if (known.has(entryAnilistId)) {
    return decideAnimeEntryRedirect(entryAnilistId, true, undefined);
  }

  const live = await resolveCanonicalAnilistEntries([entryAnilistId]);
  return decideAnimeEntryRedirect(
    entryAnilistId,
    false,
    live.get(entryAnilistId),
  );
};
