import "server-only";

import type {
  AnimeContentIdentity,
  ContentCatalog,
  ContentIdentity,
  MovieContentIdentity,
  StoredContentRef,
  TvContentIdentity,
} from "@/lib/content/content-catalog";
import { getCachedAnilistTvMedia } from "@/lib/anilist-tv-detail";
import { readMemoryCacheClock } from "@/lib/cache/memory-cache-clock";
import { getFribbMapping, getTmdbIdFromFribb } from "@/lib/fribb-mapping";
import { tmdb } from "@/tmdb/api";

const IDENTITY_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const IDENTITY_CACHE_MAX = 2_000;

type IdentityCacheEntry = {
  identity: ContentIdentity;
  expiresAt: number;
};

const identityCache = new Map<string, IdentityCacheEntry>();
const inflight = new Map<string, Promise<ContentIdentity>>();

const cacheKeyForRef = (ref: StoredContentRef): string =>
  [
    ref.mediaType,
    ref.contentId,
    ref.contentCatalog ?? "",
    ref.anilistId ?? "",
    ref.tmdbId ?? "",
  ].join(":");

const readCachedIdentity = (key: string): ContentIdentity | null => {
  const cached = identityCache.get(key);
  if (!cached) {
    return null;
  }
  if (cached.expiresAt <= readMemoryCacheClock()) {
    identityCache.delete(key);
    return null;
  }
  return cached.identity;
};

const writeCachedIdentity = (key: string, identity: ContentIdentity): void => {
  identityCache.set(key, {
    identity,
    expiresAt: readMemoryCacheClock() + IDENTITY_CACHE_TTL_MS,
  });
  if (identityCache.size <= IDENTITY_CACHE_MAX) {
    return;
  }
  const oldest = identityCache.keys().next().value;
  if (oldest) {
    identityCache.delete(oldest);
  }
};

const resolveMappedTmdbTvId = async (
  anilistId: number,
): Promise<number | null> => {
  try {
    const mappedRoute = await getTmdbIdFromFribb(anilistId);
    return mappedRoute?.type === "tv" && mappedRoute.id > 0
      ? mappedRoute.id
      : null;
  } catch {
    return null;
  }
};

const animeIdentity = async (
  anilistId: number,
  storedTmdbId: number | null,
): Promise<AnimeContentIdentity> => ({
  kind: "anime",
  anilistId,
  tmdbId: storedTmdbId ?? (await resolveMappedTmdbTvId(anilistId)),
});

const tvIdentity = (tmdbId: number): TvContentIdentity => ({
  kind: "tv",
  tmdbId,
});

const movieIdentity = (tmdbId: number): MovieContentIdentity => ({
  kind: "movie",
  tmdbId,
});

const probeTmdbTvExists = async (contentId: number): Promise<boolean> => {
  try {
    const detail = await tmdb.tv.detail({ id: String(contentId) });
    return Boolean(detail && typeof detail === "object" && "id" in detail);
  } catch {
    return false;
  }
};

const probeAnilistExists = async (contentId: number): Promise<boolean> => {
  try {
    const media = await getCachedAnilistTvMedia(contentId);
    return media != null;
  } catch {
    return false;
  }
};

const resolveLegacyTvIdentity = async (
  contentId: number,
): Promise<ContentIdentity> => {
  // A live TMDB show wins. AniList 1399 (Macross) must not relabel TMDB 1399 (Game of Thrones).
  if (await probeTmdbTvExists(contentId)) {
    return tvIdentity(contentId);
  }

  try {
    const mapping = await getFribbMapping();
    if (mapping[contentId]) {
      return await animeIdentity(contentId, null);
    }
  } catch {
    // fall through
  }

  if (await probeAnilistExists(contentId)) {
    return await animeIdentity(contentId, null);
  }

  return tvIdentity(contentId);
};

const resolveTvIdentity = async (
  ref: StoredContentRef,
): Promise<ContentIdentity> => {
  const catalog = ref.contentCatalog;
  const anilistId = ref.anilistId;
  const storedTmdbId = ref.tmdbId ?? null;

  if (catalog === "anime" || anilistId) {
    return await animeIdentity(anilistId ?? ref.contentId, storedTmdbId);
  }

  if (catalog === "tmdb" && anilistId) {
    return tvIdentity(storedTmdbId ?? ref.contentId);
  }

  if (
    catalog === "tmdb" &&
    !anilistId &&
    storedTmdbId != null &&
    storedTmdbId !== ref.contentId
  ) {
    return tvIdentity(storedTmdbId);
  }

  if (
    catalog === "tmdb" &&
    !anilistId &&
    (storedTmdbId ?? ref.contentId) === ref.contentId
  ) {
    const legacy = await resolveLegacyTvIdentity(ref.contentId);
    if (legacy.kind === "anime") {
      return legacy;
    }
    return tvIdentity(ref.contentId);
  }

  return resolveLegacyTvIdentity(ref.contentId);
};

const loadContentIdentity = async (
  ref: StoredContentRef,
): Promise<ContentIdentity> => {
  if (ref.mediaType === "movie") {
    return movieIdentity(ref.contentId);
  }

  return resolveTvIdentity(ref);
};

export async function resolveContentIdentity(
  ref: StoredContentRef,
): Promise<ContentIdentity> {
  const cacheKey = cacheKeyForRef(ref);
  const cached = readCachedIdentity(cacheKey);
  if (cached) {
    return cached;
  }

  const pending = inflight.get(cacheKey);
  if (pending) {
    return pending;
  }

  const promise = loadContentIdentity(ref)
    .then((identity) => {
      writeCachedIdentity(cacheKey, identity);
      return identity;
    })
    .finally(() => {
      inflight.delete(cacheKey);
    });

  inflight.set(cacheKey, promise);
  return promise;
}

export async function resolveStoredContentCatalog(
  ref: StoredContentRef,
): Promise<ContentCatalog> {
  const identity = await resolveContentIdentity(ref);
  return identity.kind === "anime" ? "anime" : "tmdb";
}

export const clearContentIdentityCacheForTests = (): void => {
  identityCache.clear();
  inflight.clear();
};
