import "server-only";

import {
  FRIBB_BUNDLED_FILE,
  readBundledJson,
} from "@/lib/anime/bundled-mapping-files";
import {
  findAnilistIdByTmdbId,
  normalizeFribbTmdbShowId,
  normalizeFribbTmdbId,
  parseFribbAnimeList,
  resolveFribbPlaybackCoords,
  resolveFribbTmdbMapping,
  type FribbAnimeRow,
  type FribbMappingItem,
  type FribbTmdbEntry,
  type FribbTmdbMapping,
} from "@/lib/fribb-core";
import { fetchEffect, readJson, runEffect } from "@/lib/effect";
import { applyHubDayCacheLife } from "@/lib/server/route-cache-life";
import { shareResolved } from "@/lib/server/share-resolved";

export type {
  FribbAnimeRow,
  FribbMappingItem,
  FribbTmdbEntry,
  FribbTmdbMapping,
};
export {
  findAnilistIdByTmdbId,
  normalizeFribbTmdbShowId,
  normalizeFribbTmdbId,
  resolveFribbPlaybackCoords,
  resolveFribbTmdbMapping,
};

const FRIBB_URL =
  "https://raw.githubusercontent.com/Fribb/anime-lists/master/anime-list-mini.json";
const FRIBB_FETCH_TIMEOUT_MS = 8000;

let sharedFribbList: Promise<FribbAnimeRow[]> | null = null;
let sharedFribbRawList: Promise<FribbMappingItem[]> | null = null;
let sharedFribbMapping: Promise<Record<number, FribbTmdbEntry>> | null = null;

const loadFribbRawListUncached = async (): Promise<FribbMappingItem[]> => {
  const bundled = await readBundledJson<FribbMappingItem[]>(FRIBB_BUNDLED_FILE);
  if (bundled) {
    return bundled;
  }

  const res = await runEffect(
    fetchEffect({
      service: "fribb",
      input: FRIBB_URL,
      timeoutMs: FRIBB_FETCH_TIMEOUT_MS,
      init: { cache: "no-store" },
    }),
  );
  if (!res.ok) {
    throw new Error(`Fribb mapping fetch failed with status ${res.status}`);
  }

  return runEffect(readJson<FribbMappingItem[]>("fribb", res));
};

const loadFribbRawListCached = async (): Promise<FribbMappingItem[]> => {
  "use cache";
  applyHubDayCacheLife();
  return loadFribbRawListUncached();
};

const loadFribbAnimeListCached = async (): Promise<FribbAnimeRow[]> => {
  "use cache";
  applyHubDayCacheLife();
  const raw = await loadFribbRawListCached();
  return parseFribbAnimeList(raw);
};

const buildFribbMappingCached = async (): Promise<
  Record<number, FribbTmdbEntry>
> => {
  "use cache";
  applyHubDayCacheLife();
  const data = await loadFribbAnimeListCached();
  const mapping: Record<number, FribbTmdbEntry> = {};

  for (const item of data) {
    if (!item.themoviedb_id) continue;

    const entry: FribbTmdbEntry = {};
    const tvId = normalizeFribbTmdbShowId(item.themoviedb_id);
    const movieId =
      typeof item.themoviedb_id === "object"
        ? normalizeFribbTmdbId(item.themoviedb_id.movie)
        : null;
    if (tvId) entry.tv = tvId;
    if (movieId) entry.movie = movieId;
    if (item.season?.tmdb && item.season.tmdb > 0) {
      entry.season = item.season.tmdb;
    }

    if (entry.tv || entry.movie) {
      mapping[item.anilist_id] = entry;
    }
  }

  return mapping;
};

export const getFribbRawList = (): Promise<FribbMappingItem[]> =>
  shareResolved(
    () => sharedFribbRawList,
    (value) => {
      sharedFribbRawList = value;
    },
    loadFribbRawListCached,
  );

export const getFribbAnimeList = (): Promise<FribbAnimeRow[]> =>
  shareResolved(
    () => sharedFribbList,
    (value) => {
      sharedFribbList = value;
    },
    loadFribbAnimeListCached,
  );

export const getFribbMapping = (): Promise<Record<number, FribbTmdbEntry>> =>
  shareResolved(
    () => sharedFribbMapping,
    (value) => {
      sharedFribbMapping = value;
    },
    buildFribbMappingCached,
  );

export const getTmdbIdFromFribb = async (
  anilistId: number,
  format?: string | null,
) => {
  const mapping = await getFribbMapping();
  return resolveFribbTmdbMapping(mapping?.[anilistId], format);
};

export const getAnilistIdFromFribb = async (
  tmdbId: number,
  type: "movie" | "tv",
) => findAnilistIdByTmdbId(await getFribbMapping(), tmdbId, type);
