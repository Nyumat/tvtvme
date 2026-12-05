import "server-only";

import {
  fetchAniListGraphql,
  isAnilistUnavailableError,
} from "@/lib/anilist-graphql";
import { CoalescingMemoryCache } from "@/lib/cache/coalescing-memory-cache";
import {
  normalizeAnimeTitle,
  stripSeasonSuffix,
} from "@/lib/scrape/anime/title-match";

const RELATION_PAGE_QUERY = `
  query AniListRelationPage($ids: [Int], $perPage: Int) {
    Page(page: 1, perPage: $perPage) {
      media(id_in: $ids, type: ANIME) {
        id
        format
        title {
          romaji
          english
        }
        seasonYear
        relations {
          edges {
            relationType
            node {
              id
              type
              format
              title {
                romaji
                english
              }
              seasonYear
            }
          }
        }
      }
    }
  }
`;

const RELATION_PAGE_CHUNK = 20;
const CANONICAL_ENTRY_HOPS = 6;
const CANONICAL_ENTRY_TIMEOUT_MS = 2_500;
const CANONICAL_CACHE_KEY = "__nyumatAnilistCanonicalEntryCache";

const NON_SEASON_CHAIN_FORMATS = new Set(["OVA", "SPECIAL", "MOVIE", "MUSIC"]);

type RelationNode = {
  id: number;
  type?: string | null;
  format?: string | null;
  title?: {
    romaji?: string | null;
    english?: string | null;
  } | null;
  seasonYear?: number | null;
};

type RelationEdge = {
  relationType?: string | null;
  node?: RelationNode | null;
};

type RelationMedia = {
  id: number;
  format?: string | null;
  title?: {
    romaji?: string | null;
    english?: string | null;
  } | null;
  relations?: {
    edges?: RelationEdge[] | null;
  } | null;
};

type AnimeTitle =
  | {
      romaji?: string | null;
      english?: string | null;
    }
  | null
  | undefined;

export type CanonicalAnilistEntry = {
  rootAnilistId: number;
  entrySeasonNumber: number;
};

export type CanonicalAnilistEntryResolution = CanonicalAnilistEntry & {
  /** False when a prequel hop was missing, so the root must not be trusted. */
  complete: boolean;
};

const canonicalEntryCache = () => {
  const store = globalThis as typeof globalThis & {
    [CANONICAL_CACHE_KEY]?: CoalescingMemoryCache;
  };
  store[CANONICAL_CACHE_KEY] ??= new CoalescingMemoryCache({
    ttlMs: 60 * 60 * 1000,
    maxEntries: 2_000,
  });
  return store[CANONICAL_CACHE_KEY];
};

const normalizedFranchiseTitles = (title: AnimeTitle): string[] =>
  [...new Set([title?.english, title?.romaji])]
    .filter((value): value is string => Boolean(value?.trim()))
    .map((value) => normalizeAnimeTitle(stripSeasonSuffix(value)))
    .filter(Boolean);

/**
 * AniList can label unrelated specials as sequels. Keep a relation in the
 * season chain only when its English or Romaji title shares the same base.
 */
export const areAnimeFranchiseTitlesCompatible = (
  current: AnimeTitle,
  related: AnimeTitle,
): boolean => {
  const currentTitles = normalizedFranchiseTitles(current);
  const relatedTitles = normalizedFranchiseTitles(related);

  return currentTitles.some((currentTitle) =>
    relatedTitles.some(
      (relatedTitle) =>
        currentTitle === relatedTitle ||
        relatedTitle.startsWith(`${currentTitle} `) ||
        currentTitle.startsWith(`${relatedTitle} `),
    ),
  );
};

const isAnimeRelationNode = (
  node: RelationNode | null | undefined,
): node is RelationNode =>
  node?.type === "ANIME" &&
  node.id > 0 &&
  node.format !== "MANGA" &&
  node.format !== "NOVEL";

export const isSeasonChainFormat = (
  format: string | null | undefined,
): boolean => !NON_SEASON_CHAIN_FORMATS.has(format ?? "");

/**
 * Side-story OVAs and movies are often marked PREQUEL/SEQUEL of the TV
 * series. Only series-like formats stay in the season chain.
 */
export const isSeasonChainRelationNode = (
  node:
    | {
        id?: number;
        type?: string | null;
        format?: string | null;
      }
    | null
    | undefined,
): boolean =>
  isAnimeRelationNode(
    node?.id
      ? {
          id: node.id,
          type: node.type,
          format: node.format,
        }
      : undefined,
  ) && isSeasonChainFormat(node?.format);

const seriesPrequel = (media: RelationMedia): RelationNode | null => {
  const matches = (media.relations?.edges ?? []).filter(
    (edge) =>
      edge.relationType === "PREQUEL" &&
      isSeasonChainRelationNode(edge.node ?? undefined) &&
      areAnimeFranchiseTitlesCompatible(media.title, edge.node?.title),
  );

  return (
    matches
      .map((edge) => edge.node)
      .filter((node): node is RelationNode => Boolean(node))
      .sort((a, b) => (a.seasonYear ?? 0) - (b.seasonYear ?? 0))
      .at(0) ?? null
  );
};

/**
 * Walk a prequel chain already loaded into `mediaById`.
 * A missing hop is incomplete: callers must not redirect on that result.
 */
export const canonicalEntryFromRelationMap = (
  entryAnilistId: number,
  mediaById: ReadonlyMap<number, RelationMedia>,
): CanonicalAnilistEntryResolution => {
  const prequelIds: number[] = [];
  let currentId = entryAnilistId;
  const visited = new Set<number>();

  while (!visited.has(currentId) && prequelIds.length < CANONICAL_ENTRY_HOPS) {
    visited.add(currentId);
    const media = mediaById.get(currentId);
    if (!media) {
      return {
        rootAnilistId: entryAnilistId,
        entrySeasonNumber: 1,
        complete: false,
      };
    }

    if (!isSeasonChainFormat(media.format)) break;

    const prequel = seriesPrequel(media);
    if (!prequel) break;
    if (!mediaById.has(prequel.id)) {
      return {
        rootAnilistId: entryAnilistId,
        entrySeasonNumber: 1,
        complete: false,
      };
    }

    prequelIds.push(prequel.id);
    currentId = prequel.id;
  }

  const seasonIds = [...prequelIds.reverse(), entryAnilistId];
  const entryIndex = seasonIds.indexOf(entryAnilistId);

  return {
    rootAnilistId: seasonIds[0] ?? entryAnilistId,
    entrySeasonNumber: Math.max(1, entryIndex + 1),
    complete: true,
  };
};

const chunkIds = (ids: readonly number[], size: number) => {
  const chunks: number[][] = [];
  for (let index = 0; index < ids.length; index += size) {
    chunks.push(ids.slice(index, index + size));
  }
  return chunks;
};

const fetchRelationPage = async (
  ids: readonly number[],
): Promise<RelationMedia[]> => {
  if (ids.length === 0) return [];

  try {
    const payload = await fetchAniListGraphql<{
      Page?: { media?: Array<RelationMedia | null> | null } | null;
    }>(
      {
        query: RELATION_PAGE_QUERY,
        variables: { ids, perPage: ids.length },
      },
      {
        timeoutMs: CANONICAL_ENTRY_TIMEOUT_MS,
        maxAttempts: 1,
        maxRetryWaitMs: 0,
      },
    );
    if (payload.status >= 400 || (payload.errors?.length ?? 0) > 0) {
      return [];
    }

    return (payload.data?.Page?.media ?? []).filter(
      (media): media is RelationMedia => Boolean(media?.id),
    );
  } catch (error) {
    if (isAnilistUnavailableError(error)) return [];
    return [];
  }
};

const loadRelationGraph = async (
  entryIds: readonly number[],
): Promise<Map<number, RelationMedia>> => {
  const mediaById = new Map<number, RelationMedia>();
  let pending = [...new Set(entryIds)];

  for (let hop = 0; hop < CANONICAL_ENTRY_HOPS && pending.length > 0; hop++) {
    const wanted = pending.filter((id) => !mediaById.has(id));
    pending = [];
    if (wanted.length === 0) break;

    const fetchedIds = new Set<number>();
    const pages = await Promise.all(
      chunkIds(wanted, RELATION_PAGE_CHUNK).map((ids) =>
        fetchRelationPage(ids),
      ),
    );
    for (const media of pages.flat()) {
      mediaById.set(media.id, media);
      fetchedIds.add(media.id);
    }
    if (fetchedIds.size === 0) break;

    for (const id of wanted) {
      const media = mediaById.get(id);
      if (!media || !isSeasonChainFormat(media.format)) continue;
      const prequel = seriesPrequel(media);
      if (prequel && !mediaById.has(prequel.id)) {
        pending.push(prequel.id);
      }
    }
  }

  return mediaById;
};

/**
 * Prequel-only franchise root for catalog links and the detail redirect.
 * One or two small AniList queries, cached for an hour. A failed lookup is
 * omitted so the caller keeps the original id instead of guessing a root.
 */
export const resolveCanonicalAnilistEntries = async (
  ids: readonly number[],
): Promise<Map<number, CanonicalAnilistEntry>> => {
  const cache = canonicalEntryCache();
  const unique = [
    ...new Set(ids.filter((id) => Number.isInteger(id) && id > 0)),
  ];
  const result = new Map<number, CanonicalAnilistEntry>();
  const missing: number[] = [];

  for (const id of unique) {
    const hit = cache.get<CanonicalAnilistEntry>(String(id));
    if (hit) {
      result.set(id, hit);
      continue;
    }
    missing.push(id);
  }

  if (missing.length === 0) return result;

  const graph = await loadRelationGraph(missing);
  for (const id of missing) {
    const resolved = canonicalEntryFromRelationMap(id, graph);
    if (!resolved.complete) continue;
    const entry: CanonicalAnilistEntry = {
      rootAnilistId: resolved.rootAnilistId,
      entrySeasonNumber: resolved.entrySeasonNumber,
    };
    cache.set(String(id), entry);
    result.set(id, entry);
  }

  return result;
};
