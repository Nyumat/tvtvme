import type { MappingSegment } from "@/lib/anime/tmdb-anilist-map";

const uniquePositive = (values: readonly number[]): number[] =>
  [
    ...new Set(values.filter((value) => Number.isInteger(value) && value > 0)),
  ].sort((left, right) => left - right);

/**
 * Tabs follow seasons TMDB actually publishes. A bundled season number that
 * is not on the show is a stale duplicate. Shell seasons missing from that
 * bundle still get a tab, which is how one AniList series covers One Piece.
 */
export const seasonNumbersForGroupedDisplay = (input: {
  shellSeasonNumbers: readonly number[];
  groupedSeasonNumbers: readonly number[];
}): number[] => {
  const grouped = uniquePositive(input.groupedSeasonNumbers);
  if (grouped.length === 0) return [];

  const shell = uniquePositive(input.shellSeasonNumbers);
  if (shell.length === 0) return grouped;

  const published = new Set(shell);
  const kept = grouped.filter((seasonNumber) => published.has(seasonNumber));
  const missing = shell.filter((seasonNumber) => !kept.includes(seasonNumber));
  return [...kept, ...missing].sort((left, right) => left - right);
};

const regularSegments = (
  segments: readonly MappingSegment[],
): MappingSegment[] =>
  segments
    .filter((segment) => !segment.isSpecial && segment.startEpisode > 0)
    .sort((left, right) => left.startEpisode - right.startEpisode);

/**
 * Some AniBridge season keys store the show's absolute episode numbers
 * (`s2` = 62-77) even though that TMDB season numbers locally from 1.
 */
export const mappingSegmentsUseAbsoluteNumbers = (
  segments: readonly MappingSegment[],
  tmdbEpisodeCount: number | null,
): boolean => {
  if (!tmdbEpisodeCount || tmdbEpisodeCount <= 0) return false;
  const regular = regularSegments(segments);
  const first = regular[0];
  if (!first) return false;
  return first.startEpisode > tmdbEpisodeCount;
};

export const anilistEpisodeForAbsoluteSeason = (
  segments: readonly MappingSegment[],
  localEpisodeNumber: number,
): { anilistId: number; absoluteEpisode: number } | null => {
  const regular = regularSegments(segments);
  const origin = regular[0];
  if (!origin || localEpisodeNumber <= 0) return null;

  const absoluteEpisode = origin.startEpisode + localEpisodeNumber - 1;
  const segment =
    regular.find(
      (candidate) =>
        absoluteEpisode >= candidate.startEpisode &&
        absoluteEpisode <= candidate.endEpisode,
    ) ?? regular[regular.length - 1];
  if (!segment) return null;

  return { anilistId: segment.anilistMediaId, absoluteEpisode };
};
