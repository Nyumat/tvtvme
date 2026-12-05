import "server-only";

import { getAniBridgeMappings } from "@/lib/anime/anibridge-mappings";
import { collectAniBridgeAnilistIdsForTmdbShow } from "@/lib/anime/anibridge-season-segments";
import type { MalAnimeWithRelated } from "@/lib/mal/client";
import type { FribbAnimeRow } from "@/lib/fribb-mapping";
import {
  getFribbAnimeList,
  normalizeFribbTmdbShowId,
} from "@/lib/fribb-mapping";

export type FallbackRelationNode = {
  id: number;
  type?: string | null;
  format?: string | null;
  title?: {
    romaji?: string | null;
    english?: string | null;
  } | null;
  seasonYear?: number | null;
  episodes?: number | null;
};

export type FallbackRelationMedia = {
  id: number;
  format?: string | null;
  title?: {
    romaji?: string | null;
    english?: string | null;
  } | null;
  seasonYear?: number | null;
  relations?: {
    edges?: Array<{
      relationType?: string | null;
      node?: FallbackRelationNode | null;
    }> | null;
  } | null;
};

const fribbTmdbSeasonNumber = (row: FribbAnimeRow): number => {
  const season = row.season?.tmdb;
  if (season === undefined || season === null || season === 0) {
    return 1;
  }
  return season;
};

/**
 * All AniList IDs that Fribb maps onto the same TMDB TV show, ordered by
 * TMDB season then episode offset (split cours stay separate entries).
 */
const NON_TV_FRANCHISE_TYPES = new Set(["MOVIE", "OVA", "SPECIAL", "MUSIC"]);

/** Movies, OVAs, and season-0 specials share the TMDB show id but are not cours. */
const isTvFranchiseRow = (row: FribbAnimeRow): boolean => {
  if (row.season?.tmdb === 0) return false;
  const type = row.type?.trim().toUpperCase();
  if (type && NON_TV_FRANCHISE_TYPES.has(type)) return false;
  return true;
};

export const collectFribbTmdbFranchiseSeasonIds = (
  rows: readonly FribbAnimeRow[],
  entryAnilistId: number,
): number[] | null => {
  const entry = rows.find((row) => row.anilist_id === entryAnilistId);
  if (!entry) return null;

  const tmdbShowId = normalizeFribbTmdbShowId(entry.themoviedb_id);
  if (!tmdbShowId) return null;

  const siblings = rows
    .filter(
      (row) =>
        normalizeFribbTmdbShowId(row.themoviedb_id) === tmdbShowId &&
        isTvFranchiseRow(row),
    )
    .sort((left, right) => {
      const seasonDiff =
        fribbTmdbSeasonNumber(left) - fribbTmdbSeasonNumber(right);
      if (seasonDiff !== 0) return seasonDiff;
      const offsetDiff =
        (left.episode_offset?.tmdb ?? 0) - (right.episode_offset?.tmdb ?? 0);
      if (offsetDiff !== 0) return offsetDiff;
      return left.anilist_id - right.anilist_id;
    });

  const seasonIds = [...new Set(siblings.map((row) => row.anilist_id))];
  if (!seasonIds.includes(entryAnilistId)) return null;
  return seasonIds;
};

const fribbSeasonPosition = (
  rowsById: ReadonlyMap<number, FribbAnimeRow>,
  anilistId: number,
): [number, number] => {
  const row = rowsById.get(anilistId);
  if (!row) return [Number.POSITIVE_INFINITY, 0];
  return [fribbTmdbSeasonNumber(row), row.episode_offset?.tmdb ?? 0];
};

const fribbPositionAtOrBefore = (
  left: [number, number],
  right: [number, number],
): boolean =>
  left[0] < right[0] || (left[0] === right[0] && left[1] <= right[1]);

/** Insert Fribb-only ids into AniBridge's order by Fribb season/episode offset. */
export const slotFribbOnlySeasons = (
  ordered: readonly number[],
  fribbOrder: readonly number[],
  rows: readonly FribbAnimeRow[],
): number[] => {
  const rowsById = new Map(rows.map((row) => [row.anilist_id, row]));
  const result = [...ordered];
  for (const id of fribbOrder) {
    if (result.includes(id)) continue;
    const position = fribbSeasonPosition(rowsById, id);
    let insertAt = 0;
    result.forEach((knownId, index) => {
      if (
        fribbPositionAtOrBefore(
          fribbSeasonPosition(rowsById, knownId),
          position,
        )
      ) {
        insertAt = index + 1;
      }
    });
    result.splice(insertAt, 0, id);
  }
  return result;
};

export const resolveFribbTmdbFranchiseSeasonIds = async (
  entryAnilistId: number,
): Promise<number[] | null> => {
  try {
    const rows = await getFribbAnimeList();
    const ids = collectFribbTmdbFranchiseSeasonIds(rows, entryAnilistId);
    const entry = rows.find((row) => row.anilist_id === entryAnilistId);
    const showId = normalizeFribbTmdbShowId(entry?.themoviedb_id);
    if (!ids || !showId) return ids;

    // Fribb can mix absolute episode offsets with older season assignments.
    // AniBridge's ordered ranges keep those cours in broadcast order.
    const ordered = collectAniBridgeAnilistIdsForTmdbShow(
      await getAniBridgeMappings(),
      showId,
    ).filter((id) => ids.includes(id));
    if (ordered.length === ids.length) return ordered;
    if (ordered.length === 0) return ids;
    // A cour newer than AniBridge keeps AniBridge's order for the known ones
    // and slots in after the last known cour that Fribb places before it.
    return slotFribbOnlySeasons(ordered, ids, rows);
  } catch {
    return null;
  }
};

const malMediaTypeToAniListFormat = (
  mediaType: string | undefined,
): string | null => {
  if (!mediaType) return null;
  switch (mediaType) {
    case "tv":
      return "TV";
    case "ona":
      return "ONA";
    case "ova":
      return "OVA";
    case "movie":
      return "MOVIE";
    case "special":
    case "tv_special":
      return "SPECIAL";
    case "music":
      return "MUSIC";
    default:
      return mediaType.toUpperCase();
  }
};

const malRelationToAniList = (relationType: string): string | null => {
  switch (relationType.toLowerCase()) {
    case "prequel":
      return "PREQUEL";
    case "sequel":
      return "SEQUEL";
    case "parent_story":
      return "PARENT";
    case "side_story":
      return "SIDE_STORY";
    default:
      return null;
  }
};

export const malAnimeToRelationMedia = (
  anilistId: number,
  mal: MalAnimeWithRelated,
  malToAnilist: ReadonlyMap<number, number>,
): FallbackRelationMedia => {
  const edges = (mal.related_anime ?? [])
    .map((edge) => {
      const relationType = malRelationToAniList(edge.relation_type);
      const relatedAnilistId = malToAnilist.get(edge.node.id);
      if (!relationType || !relatedAnilistId) return null;

      return {
        relationType,
        node: {
          id: relatedAnilistId,
          type: "ANIME",
          format: malMediaTypeToAniListFormat(edge.node.media_type),
          title: {
            romaji: edge.node.title,
            english: edge.node.alternative_titles?.en ?? null,
          },
          seasonYear: edge.node.start_season?.year ?? null,
        } satisfies FallbackRelationNode,
      };
    })
    .filter((edge): edge is NonNullable<typeof edge> => edge !== null);

  return {
    id: anilistId,
    format: malMediaTypeToAniListFormat(mal.media_type),
    title: {
      romaji: mal.title,
      english: mal.alternative_titles?.en ?? null,
    },
    seasonYear: mal.start_season?.year ?? null,
    relations: { edges },
  };
};
