import "server-only";

import {
  resolveCanonicalAnilistEntries,
  type CanonicalAnilistEntry,
} from "@/lib/anilist-canonical-entry";
import { buildFranchiseFromSeasonIds } from "@/lib/anilist-franchise";
import { collectFribbTmdbFranchiseSeasonIds } from "@/lib/anilist-franchise-fallback";
import {
  getFribbAnimeList,
  getFribbMapping,
  type FribbTmdbEntry,
} from "@/lib/fribb-mapping";

const NON_TV_FORMATS = new Set(["MOVIE", "OVA", "SPECIAL", "MUSIC"]);

export type FranchiseHrefSource = {
  id: number;
  format?: string | null;
};

/**
 * Canonical `/anime/{root}?season=N` targets for catalog cards.
 * Fribb-mapped shows resolve locally. Only unmapped TV ids hit AniList,
 * and that lookup is cached so a later click does not wait on it again.
 */
export const resolveFranchiseHrefTargets = async (
  entries: readonly FranchiseHrefSource[],
): Promise<Map<number, CanonicalAnilistEntry>> => {
  const targets = new Map<number, CanonicalAnilistEntry>();
  const seen = new Set<number>();
  const tvEntries: FranchiseHrefSource[] = [];

  for (const entry of entries) {
    if (!Number.isInteger(entry.id) || entry.id <= 0 || seen.has(entry.id)) {
      continue;
    }
    seen.add(entry.id);
    const format = entry.format?.trim().toUpperCase() ?? "";
    if (format && NON_TV_FORMATS.has(format)) continue;
    tvEntries.push(entry);
  }

  if (tvEntries.length === 0) return targets;

  let mapping: Record<number, FribbTmdbEntry> | null = null;
  let rows: Awaited<ReturnType<typeof getFribbAnimeList>> | null = null;
  try {
    [mapping, rows] = await Promise.all([
      getFribbMapping(),
      getFribbAnimeList(),
    ]);
  } catch {
    mapping = null;
    rows = null;
  }

  const needsLive: number[] = [];
  for (const entry of tvEntries) {
    const fribb = mapping?.[entry.id];
    if (fribb?.tv && rows) {
      const seasonIds = collectFribbTmdbFranchiseSeasonIds(rows, entry.id);
      if (seasonIds && seasonIds.length > 1) {
        const franchise = buildFranchiseFromSeasonIds(entry.id, seasonIds);
        if (franchise.rootAnilistId !== entry.id) {
          targets.set(entry.id, {
            rootAnilistId: franchise.rootAnilistId,
            entrySeasonNumber: franchise.entrySeasonNumber,
          });
        }
      }
      continue;
    }

    needsLive.push(entry.id);
  }

  if (needsLive.length === 0) return targets;

  const live = await resolveCanonicalAnilistEntries(needsLive);
  for (const [id, canonical] of live) {
    if (canonical.rootAnilistId !== id) {
      targets.set(id, canonical);
    }
  }

  return targets;
};
