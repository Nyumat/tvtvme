import "server-only";

import {
  ANIBRIDGE_BUNDLED_FILE,
  readBundledJson,
} from "@/lib/anime/bundled-mapping-files";
import {
  anibridgeTmdbSeasonKey,
  buildAniBridgeSeasonSegments,
  collectAniBridgeAnilistIdsForTmdbShow,
  episodeMatchesAniBridgeSeason,
  resolveAniBridgeAnilistIdForTmdbShow,
  resolveAniBridgeMalPlaybackTarget,
  resolveAniBridgePlaybackCoords,
  resolveAniBridgeTmdbShowIdForAnilist,
  type AniBridgeSeasonMappings,
} from "@/lib/anime/anibridge-season-segments";
import { applyHubDayCacheLife } from "@/lib/server/route-cache-life";
import { shareResolved } from "@/lib/server/share-resolved";

export type { AniBridgeSeasonMappings };
export {
  anibridgeTmdbSeasonKey,
  buildAniBridgeSeasonSegments,
  collectAniBridgeAnilistIdsForTmdbShow,
  episodeMatchesAniBridgeSeason,
  resolveAniBridgeAnilistIdForTmdbShow,
  resolveAniBridgeMalPlaybackTarget,
  resolveAniBridgePlaybackCoords,
  resolveAniBridgeTmdbShowIdForAnilist,
};

const ANIBRIDGE_URL =
  "https://github.com/anibridge/anibridge-mappings/releases/download/v3/mappings.min.json";
const FETCH_TIMEOUT_MS = 30_000;

let sharedMappings: Promise<AniBridgeSeasonMappings> | null = null;

const loadAniBridgeMappingsUncached =
  async (): Promise<AniBridgeSeasonMappings> => {
    const bundled = await readBundledJson<AniBridgeSeasonMappings>(
      ANIBRIDGE_BUNDLED_FILE,
    );
    if (bundled) {
      return bundled;
    }

    const response = await fetch(ANIBRIDGE_URL, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(`AniBridge mappings fetch failed: ${response.status}`);
    }

    return (await response.json()) as AniBridgeSeasonMappings;
  };

const loadAniBridgeMappingsCached =
  async (): Promise<AniBridgeSeasonMappings> => {
    "use cache";
    applyHubDayCacheLife();
    return loadAniBridgeMappingsUncached();
  };

export const getAniBridgeMappings = (): Promise<AniBridgeSeasonMappings> =>
  shareResolved(
    () => sharedMappings,
    (value) => {
      sharedMappings = value;
    },
    loadAniBridgeMappingsCached,
  );
