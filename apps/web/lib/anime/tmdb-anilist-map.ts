import type { Episode } from "@/lib/domain/typings";

export type MappingSegment = {
  startEpisode: number;
  endEpisode: number;
  anilistMediaId: number;
  /** SPECIAL/OVA entry mapped into a regular TMDB season. */
  isSpecial?: boolean;
};

/**
 * Bundled AniBridge ranges can be open-ended (`"49-"`), which we encode as an
 * `endEpisode` of `Number.MAX_SAFE_INTEGER`. Building a list straight from such
 * a segment would loop for billions of iterations and hang the request, so
 * callers must supply the real TMDB episode ceiling. This absolute cap is a
 * belt-and-braces guard for any caller that forgets.
 */
const MAX_EPISODE_CEILING = 10_000;

export const buildEpisodesFromMappingSegments = (
  segments: readonly MappingSegment[],
  options?: {
    posterPath?: string | null;
    runtime?: number | null;
    maxEpisodeNumber?: number | null;
  },
): Episode[] => {
  const episodes: Episode[] = [];
  const requestedCeiling = options?.maxEpisodeNumber;
  const episodeCeiling =
    typeof requestedCeiling === "number" &&
    Number.isFinite(requestedCeiling) &&
    requestedCeiling > 0
      ? Math.floor(requestedCeiling)
      : MAX_EPISODE_CEILING;

  for (const segment of segments) {
    const startEpisode = Math.max(1, Math.floor(segment.startEpisode));
    const endEpisode = Math.min(Math.floor(segment.endEpisode), episodeCeiling);

    for (
      let tmdbEpisode = startEpisode;
      tmdbEpisode <= endEpisode;
      tmdbEpisode += 1
    ) {
      const relativeEpisode = tmdbEpisode - startEpisode + 1;
      episodes.push({
        id: segment.anilistMediaId * 10_000 + tmdbEpisode,
        name: `Episode ${relativeEpisode}`,
        overview: "",
        episode_number: tmdbEpisode,
        air_date: "",
        still_path: options?.posterPath ?? null,
        runtime: options?.runtime ?? null,
        vote_average: 0,
        vote_count: 0,
        sourceAnilistId: segment.anilistMediaId,
        sourceEpisodeNumber: relativeEpisode,
      });
    }
  }

  return episodes;
};

/**
 * TMDB season episodes stop before one-off specials (Attack on Titan Final
 * Chapters are season-0 entries, mapped as episodes past the season list).
 * The cour ceiling must not delete those segments.
 */
export const buildEpisodesFromMappingSegmentsPreservingSpecials = (
  segments: readonly MappingSegment[],
  options?: {
    posterPath?: string | null;
    runtime?: number | null;
    maxEpisodeNumber?: number | null;
  },
): Episode[] => {
  const regular: MappingSegment[] = [];
  const specials: MappingSegment[] = [];
  for (const segment of segments) {
    if (segment.isSpecial) {
      specials.push(segment);
    } else {
      regular.push(segment);
    }
  }

  const regularEpisodes = buildEpisodesFromMappingSegments(regular, options);
  if (specials.length === 0) return regularEpisodes;

  return [
    ...regularEpisodes,
    ...buildEpisodesFromMappingSegments(specials, {
      posterPath: options?.posterPath,
      runtime: null,
    }),
  ];
};

export const courSelectSpecialIndex = (
  segments: readonly MappingSegment[],
  index: number,
): number | null => {
  const segment = segments[index];
  if (!segment?.isSpecial) {
    return null;
  }

  let specialIndex = 0;
  for (let cursor = 0; cursor < index; cursor += 1) {
    if (segments[cursor]?.isSpecial) {
      specialIndex += 1;
    }
  }
  return specialIndex;
};

/** Episodes that belong to the cour/special currently selected in the part menu. */
export const episodesForSelectedCour = (
  episodes: readonly Episode[],
  segments: readonly MappingSegment[],
  selectedIndex: number,
): Episode[] => {
  if (segments.length === 0) return [...episodes];
  const segment = segments[selectedIndex];
  if (!segment) return [...episodes];

  const filtered = episodes.filter(
    (episode) =>
      episode.episode_number >= segment.startEpisode &&
      episode.episode_number <= segment.endEpisode,
  );
  if (filtered.length > 0) return filtered;

  let maxLoaded = 0;
  for (const episode of episodes) {
    if (episode.episode_number > maxLoaded) maxLoaded = episode.episode_number;
  }
  // A part whose range starts past the loaded list is a missing special, not
  // an invitation to show every earlier episode.
  if (segment.startEpisode > maxLoaded) return [];
  if (selectedIndex === segments.length - 1) return [];
  return [...episodes];
};

export const buildUnknownEpisodeCountSegment = (input: {
  anilistMediaId: number;
  tmdbEpisodeCount: number;
  tmdbEpisodeNumbers: readonly number[];
}): MappingSegment => {
  const lastPositiveEpisodeNumber = Math.max(
    0,
    ...input.tmdbEpisodeNumbers.filter(
      (episodeNumber) => Number.isInteger(episodeNumber) && episodeNumber > 0,
    ),
  );

  return {
    startEpisode: 1,
    endEpisode: Math.max(input.tmdbEpisodeCount, lastPositiveEpisodeNumber),
    anilistMediaId: input.anilistMediaId,
  };
};

export type MappingConfidence = "high" | "low";

export type TmdbAnilistMapResponse = {
  tmdbShowId: number;
  tmdbSeason?: number;
  segments: MappingSegment[];
  confidence: MappingConfidence;
  isAdult: boolean;
  source?: string;
};

export const findSegmentForEpisode = (
  segments: readonly MappingSegment[],
  tmdbEpisodeNumber: number,
): MappingSegment | null => {
  for (const segment of segments) {
    if (
      tmdbEpisodeNumber >= segment.startEpisode &&
      tmdbEpisodeNumber <= segment.endEpisode
    ) {
      return segment;
    }
  }

  return null;
};

export const relativeEpisodeInSegment = (
  segment: MappingSegment,
  tmdbEpisodeNumber: number,
): number => tmdbEpisodeNumber - segment.startEpisode + 1;

/** 1-based anime season index from AniList segments (not TMDB season_number). */
export const animeSeasonNumberForEpisode = (
  segments: readonly MappingSegment[],
  tmdbEpisodeNumber: number,
): number | null => {
  const index = segments.findIndex(
    (segment) =>
      tmdbEpisodeNumber >= segment.startEpisode &&
      tmdbEpisodeNumber <= segment.endEpisode,
  );
  return index >= 0 ? index + 1 : null;
};

export const toAnimeDisplayCoords = (
  segments: readonly MappingSegment[],
  tmdbEpisodeNumber: number,
): { seasonNumber: number; episodeNumber: number } | null => {
  const segment = findSegmentForEpisode(segments, tmdbEpisodeNumber);
  const seasonNumber = animeSeasonNumberForEpisode(segments, tmdbEpisodeNumber);
  if (!segment || seasonNumber == null) {
    return null;
  }

  return {
    seasonNumber,
    episodeNumber: relativeEpisodeInSegment(segment, tmdbEpisodeNumber),
  };
};

export const inferMappingConfidence = (
  segments: readonly MappingSegment[],
  candidateCount: number,
  sourceAnilistId?: number | null,
): MappingConfidence => {
  if (segments.length === 0 || candidateCount === 0) {
    return "low";
  }

  if (sourceAnilistId) {
    const usesSource = segments.some(
      (segment) => segment.anilistMediaId === sourceAnilistId,
    );
    if (usesSource) {
      return "high";
    }
  }

  if (candidateCount === 1 && segments.length === 1) {
    return "high";
  }

  if (segments.length > 1) {
    return "high";
  }

  return "low";
};

export type ResolvedAnimeEpisodeCoords = {
  anilistId: number;
  relativeEpisodeNumber: number;
  /** 1-based index among mapping segments when multi-cour TMDB seasons are split. */
  animeSeasonNumber: number | null;
  animeInfo: {
    anilistId: number;
    startEpisode: number;
    endEpisode: number;
  };
  confidence: MappingConfidence;
};

export const resolveAnimeEpisodeCoords = (input: {
  segments: readonly MappingSegment[];
  tmdbEpisodeNumber: number;
  fallbackAnilistId: number;
  confidence: MappingConfidence;
}): ResolvedAnimeEpisodeCoords => {
  const segment = findSegmentForEpisode(
    input.segments,
    input.tmdbEpisodeNumber,
  );

  if (segment) {
    return {
      anilistId: segment.anilistMediaId,
      relativeEpisodeNumber: relativeEpisodeInSegment(
        segment,
        input.tmdbEpisodeNumber,
      ),
      animeSeasonNumber: animeSeasonNumberForEpisode(
        input.segments,
        input.tmdbEpisodeNumber,
      ),
      animeInfo: {
        anilistId: segment.anilistMediaId,
        startEpisode: segment.startEpisode,
        endEpisode: segment.endEpisode,
      },
      confidence: input.confidence,
    };
  }

  return {
    anilistId: input.fallbackAnilistId,
    relativeEpisodeNumber: input.tmdbEpisodeNumber,
    animeSeasonNumber: null,
    animeInfo: {
      anilistId: input.fallbackAnilistId,
      startEpisode: 1,
      endEpisode: Number.MAX_SAFE_INTEGER,
    },
    confidence: "low",
  };
};

export type EpisodeListPresentation = {
  splitCour: boolean;
  showTmdbSeasonSelect: boolean;
  showAnilistSeasonSelect: boolean;
  showCourSelect: boolean;
  courSelectReplacesSeasons: boolean;
};

export const episodeListPresentation = (input: {
  tmdbSeasonCount: number;
  segmentCount: number;
  isAnilistRoute?: boolean;
  anilistFranchiseSeasonCount?: number;
  anilistSegmentsInDisplaySeason?: number;
}): EpisodeListPresentation => {
  if (input.isAnilistRoute) {
    const franchiseCount = input.anilistFranchiseSeasonCount ?? 1;
    const segmentsInSeason =
      input.anilistSegmentsInDisplaySeason ?? input.segmentCount;
    return {
      splitCour: segmentsInSeason > 1,
      showTmdbSeasonSelect: false,
      showAnilistSeasonSelect: franchiseCount > 1,
      showCourSelect: input.segmentCount > 1 && segmentsInSeason > 1,
      courSelectReplacesSeasons: false,
    };
  }

  const splitCour = input.segmentCount > 1;
  const courSelectReplacesSeasons = splitCour && input.tmdbSeasonCount <= 1;

  return {
    splitCour,
    showTmdbSeasonSelect: !courSelectReplacesSeasons,
    showAnilistSeasonSelect: false,
    showCourSelect: splitCour,
    courSelectReplacesSeasons,
  };
};

export const formatCourSelectLabel = (
  segment: MappingSegment,
  index: number,
  options: { besideTmdbSeasons: boolean; specialIndex?: number },
): string => {
  if (typeof options.specialIndex === "number") {
    return `Special ${options.specialIndex + 1}`;
  }

  if (!options.besideTmdbSeasons) {
    return `Season ${index + 1}`;
  }

  const episodeCount = segment.endEpisode - segment.startEpisode + 1;
  // Open-ended AniBridge ranges encode "unknown count" as MAX_SAFE_INTEGER —
  // never render that as an episode count.
  if (!Number.isFinite(episodeCount) || episodeCount > MAX_EPISODE_CEILING) {
    return `Part ${index + 1}`;
  }
  return `Part ${index + 1} · ${episodeCount} ep${episodeCount === 1 ? "" : "s"}`;
};
