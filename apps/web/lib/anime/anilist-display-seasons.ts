import type { AniBridgeSeasonMappings } from "@/lib/anime/anibridge-season-segments";
import {
  anibridgeTmdbSeasonKey,
  buildAniBridgeSeasonSegments,
  collectAniBridgeTmdbSeasons,
} from "@/lib/anime/anibridge-season-segments";
import { mapEpisodeAcrossRanges } from "@/lib/anime/mapping-ranges";
import { mergeBundledSeasonSegments } from "@/lib/anime/season-segment-merge";
import {
  isSpecialAnimeFormat,
  tmdbZeroSeasonCoordsForAnilist,
  type SpecialSeasonGroup,
} from "@/lib/anime/special-seasons";
import {
  buildEpisodesFromMappingSegmentsPreservingSpecials,
  type MappingSegment,
} from "@/lib/anime/tmdb-anilist-map";
import type { SeasonEpisodeSource } from "@/lib/anilist-franchise-display";
import type { Episode, Season, SeasonDetails } from "@/lib/domain/typings";
import {
  fribbTmdbSeasonNumberForRow,
  normalizeFribbTmdbShowId,
  type FribbAnimeRow,
} from "@/lib/fribb-core";

export type AnilistDisplayFranchiseSeason = {
  anilistId: number;
  seasonNumber: number;
  specialGroup?: SpecialSeasonGroup;
};

export type AnilistDisplaySeasonEpisodesInput = {
  anilistId: number;
  specialGroup?: SpecialSeasonGroup;
  tmdbShowId: number | null;
  mappings: AniBridgeSeasonMappings;
  fribbRows: readonly FribbAnimeRow[];
  franchiseSeasons: readonly AnilistDisplayFranchiseSeason[];
  seasonsByAnilistId: ReadonlyMap<number, SeasonEpisodeSource>;
  buildEpisodes: (media: SeasonEpisodeSource) => Episode[];
  maxEpisodeByTmdbSeason?: ReadonlyMap<number, number | null>;
  runtime?: number | null;
};

const segmentsForSeason = (
  input: AnilistDisplaySeasonEpisodesInput,
  tmdbSeasonNumber: number,
): MappingSegment[] => {
  if (!input.tmdbShowId) return [];

  return mergeBundledSeasonSegments({
    mappings: input.mappings,
    fribbRows: input.fribbRows,
    tmdbShowId: input.tmdbShowId,
    seasonNumber: tmdbSeasonNumber,
  }).segments;
};

export const collectTmdbSeasonsForAnilistEntry = (
  mappings: AniBridgeSeasonMappings,
  tmdbShowId: number,
  anilistId: number,
  fribbRows: readonly FribbAnimeRow[] = [],
): number[] => {
  const seasons = new Set<number>();

  for (const season of collectAniBridgeTmdbSeasons(mappings)) {
    if (season.tmdbShowId !== tmdbShowId || season.seasonNumber <= 0) continue;
    const segments = buildAniBridgeSeasonSegments(
      mappings,
      tmdbShowId,
      season.seasonNumber,
    );
    if (segments.some((segment) => segment.anilistMediaId === anilistId)) {
      seasons.add(season.seasonNumber);
    }
  }

  for (const row of fribbRows) {
    if (row.anilist_id !== anilistId) continue;
    if (normalizeFribbTmdbShowId(row.themoviedb_id) !== tmdbShowId) continue;
    const seasonNumber = fribbTmdbSeasonNumberForRow(row);
    if (seasonNumber > 0) seasons.add(seasonNumber);
  }

  return [...seasons].sort((left, right) => left - right);
};

const courIdsInSeason = (segments: readonly MappingSegment[]): number[] => {
  const ids: number[] = [];
  for (const segment of segments) {
    if (segment.isSpecial) continue;
    if (!ids.includes(segment.anilistMediaId)) {
      ids.push(segment.anilistMediaId);
    }
  }
  return ids;
};

const isSoleOccupant = (
  input: AnilistDisplaySeasonEpisodesInput,
  tmdbSeasons: readonly number[],
): boolean => {
  if (tmdbSeasons.length === 0) return false;

  for (const tmdbSeasonNumber of tmdbSeasons) {
    const courIds = courIdsInSeason(segmentsForSeason(input, tmdbSeasonNumber));
    if (courIds.some((anilistId) => anilistId !== input.anilistId)) {
      return false;
    }
  }

  return true;
};

const anilistEpisodeNumberForTmdbEpisode = (
  input: AnilistDisplaySeasonEpisodesInput,
  tmdbSeasonNumber: number,
  tmdbEpisodeNumber: number,
  anilistId: number,
): number | null => {
  if (!input.tmdbShowId) return null;
  const rangeMap =
    input.mappings[
      anibridgeTmdbSeasonKey(input.tmdbShowId, tmdbSeasonNumber)
    ]?.[`anilist:${anilistId}`];
  if (!rangeMap) return null;
  return mapEpisodeAcrossRanges(tmdbEpisodeNumber, rangeMap);
};

const withMappedAnilistEpisode = (
  episode: Episode,
  input: AnilistDisplaySeasonEpisodesInput,
  tmdbSeasonNumber: number,
): Episode => {
  const anilistId = episode.sourceAnilistId;
  if (typeof anilistId !== "number") return episode;
  const anilistEpisode = anilistEpisodeNumberForTmdbEpisode(
    input,
    tmdbSeasonNumber,
    episode.episode_number,
    anilistId,
  );
  if (!anilistEpisode) return episode;
  return { ...episode, sourceEpisodeNumber: anilistEpisode };
};

const tagEpisode = (
  episode: Episode,
  input: {
    displayNumber: number;
    tmdbSeasonNumber: number;
    tmdbEpisodeNumber: number;
  },
): Episode => {
  const sourceAnilistId = episode.sourceAnilistId;
  return {
    ...episode,
    episode_number: input.displayNumber,
    id:
      typeof sourceAnilistId === "number"
        ? sourceAnilistId * 10_000 + input.displayNumber
        : episode.id,
    sourceTmdbSeasonNumber: input.tmdbSeasonNumber,
    sourceTmdbEpisodeNumber: input.tmdbEpisodeNumber,
  };
};

const episodesFromSegments = (
  segments: readonly MappingSegment[],
  input: AnilistDisplaySeasonEpisodesInput,
  tmdbSeasonNumber: number,
): Episode[] => {
  const ceiling = input.maxEpisodeByTmdbSeason?.get(tmdbSeasonNumber);
  return buildEpisodesFromMappingSegmentsPreservingSpecials(segments, {
    runtime: input.runtime,
    maxEpisodeNumber: ceiling,
  });
};

const episodesFromMedia = (
  anilistId: number,
  input: AnilistDisplaySeasonEpisodesInput,
): Episode[] => {
  const media = input.seasonsByAnilistId.get(anilistId);
  if (!media) return [];
  return input.buildEpisodes(media);
};

const buildSoleOccupantEpisodes = (
  input: AnilistDisplaySeasonEpisodesInput,
  tmdbSeasons: readonly number[],
): Episode[] => {
  const episodes: Episode[] = [];

  for (const tmdbSeasonNumber of tmdbSeasons) {
    const ownSegments = segmentsForSeason(input, tmdbSeasonNumber).filter(
      (segment) => segment.anilistMediaId === input.anilistId,
    );
    for (const mapped of episodesFromSegments(
      ownSegments,
      input,
      tmdbSeasonNumber,
    )) {
      const sourced = withMappedAnilistEpisode(mapped, input, tmdbSeasonNumber);
      episodes.push(
        tagEpisode(sourced, {
          displayNumber: sourced.episode_number,
          tmdbSeasonNumber,
          tmdbEpisodeNumber: sourced.episode_number,
        }),
      );
    }
  }

  return episodes;
};

const buildSharedSeasonEpisodes = (
  input: AnilistDisplaySeasonEpisodesInput,
  tmdbSeasons: readonly number[],
): Episode[] => {
  const episodes: Episode[] = [];
  let displayNumber = 1;
  const seen = new Set<string>();

  for (const tmdbSeasonNumber of tmdbSeasons) {
    const ownSegments = segmentsForSeason(input, tmdbSeasonNumber).filter(
      (segment) => segment.anilistMediaId === input.anilistId,
    );
    for (const mapped of episodesFromSegments(
      ownSegments,
      input,
      tmdbSeasonNumber,
    )) {
      const sourced = withMappedAnilistEpisode(mapped, input, tmdbSeasonNumber);
      // Alternate/stale TMDB season mappings can describe the same cour twice.
      // Keep one row per AniList episode, retaining its first TMDB coordinates.
      const key = `${sourced.sourceAnilistId}:${sourced.sourceEpisodeNumber}`;
      if (seen.has(key)) continue;
      seen.add(key);
      episodes.push(
        tagEpisode(sourced, {
          displayNumber,
          tmdbSeasonNumber,
          tmdbEpisodeNumber: sourced.episode_number,
        }),
      );
      displayNumber += 1;
    }
  }

  return episodes;
};

type SpecialGroupEntry = {
  episode: Episode;
  tmdbZeroSeasonEpisode: number | null;
};

const specialGroupEntries = (
  anilistId: number,
  input: AnilistDisplaySeasonEpisodesInput,
): SpecialGroupEntry[] => {
  const fromMedia = episodesFromMedia(anilistId, input);
  const coords = input.tmdbShowId
    ? tmdbZeroSeasonCoordsForAnilist(
        input.mappings,
        input.tmdbShowId,
        anilistId,
      )
    : [];
  if (coords.length === 0) {
    return fromMedia.map((episode) => ({
      episode,
      tmdbZeroSeasonEpisode: null,
    }));
  }

  return coords.map((coord) => {
    const media = fromMedia.find(
      (episode) => episode.sourceEpisodeNumber === coord.anilistEpisodeNumber,
    );
    return {
      // Placeholder name so the TMDB season-0 title wins in the overlay.
      episode: {
        id: anilistId * 10_000 + coord.anilistEpisodeNumber,
        overview: "",
        air_date: "",
        still_path: null,
        runtime: null,
        vote_average: 0,
        vote_count: 0,
        ...media,
        name: `Episode ${coord.anilistEpisodeNumber}`,
        episode_number: coord.anilistEpisodeNumber,
        sourceAnilistId: anilistId,
        sourceEpisodeNumber: coord.anilistEpisodeNumber,
      },
      tmdbZeroSeasonEpisode: coord.tmdbEpisodeNumber,
    };
  });
};

const buildSpecialGroupEpisodes = (
  group: SpecialSeasonGroup,
  input: AnilistDisplaySeasonEpisodesInput,
): Episode[] => {
  const entries = group.anilistIds.flatMap((anilistId) =>
    specialGroupEntries(anilistId, input),
  );
  const ordered =
    group.kind === "specials"
      ? [...entries].sort(
          (left, right) =>
            (left.tmdbZeroSeasonEpisode ?? Number.MAX_SAFE_INTEGER) -
            (right.tmdbZeroSeasonEpisode ?? Number.MAX_SAFE_INTEGER),
        )
      : entries;

  return ordered.map(({ episode, tmdbZeroSeasonEpisode }, index) => {
    const displayNumber = index + 1;
    const special = { ...episode, isSpecial: true };
    if (tmdbZeroSeasonEpisode === null) {
      return {
        ...special,
        episode_number: displayNumber,
        id:
          typeof episode.sourceAnilistId === "number"
            ? episode.sourceAnilistId * 10_000 + displayNumber
            : episode.id,
      };
    }
    return tagEpisode(special, {
      displayNumber,
      tmdbSeasonNumber: 0,
      tmdbEpisodeNumber: tmdbZeroSeasonEpisode,
    });
  });
};

export const buildAnilistDisplaySeasonEpisodes = (
  input: AnilistDisplaySeasonEpisodesInput,
): Episode[] => {
  if (input.specialGroup) {
    return buildSpecialGroupEpisodes(input.specialGroup, input);
  }

  if (!input.tmdbShowId) {
    return episodesFromMedia(input.anilistId, input);
  }

  const tmdbSeasons = collectTmdbSeasonsForAnilistEntry(
    input.mappings,
    input.tmdbShowId,
    input.anilistId,
    input.fribbRows,
  );

  if (tmdbSeasons.length === 0) {
    return episodesFromMedia(input.anilistId, input);
  }

  if (isSoleOccupant(input, tmdbSeasons)) {
    return buildSoleOccupantEpisodes(input, tmdbSeasons);
  }

  return buildSharedSeasonEpisodes(input, tmdbSeasons);
};

export const overlayTmdbEpisodeMetadata = (
  episodes: readonly Episode[],
  tmdbEpisodesBySeason: ReadonlyMap<number, readonly Episode[]>,
): Episode[] =>
  episodes.map((episode) => {
    const tmdbSeasonNumber = episode.sourceTmdbSeasonNumber;
    const tmdbEpisodeNumber = episode.sourceTmdbEpisodeNumber;
    if (tmdbSeasonNumber == null || !tmdbEpisodeNumber) return episode;

    const tmdbEpisode = tmdbEpisodesBySeason
      .get(tmdbSeasonNumber)
      ?.find((candidate) => candidate.episode_number === tmdbEpisodeNumber);
    if (!tmdbEpisode) return episode;

    const placeholder =
      episode.name.trim() === "" || /^Episode \d+$/.test(episode.name);

    return {
      ...episode,
      name:
        placeholder &&
        tmdbEpisode.name.trim() &&
        !/^Episode \d+$/.test(tmdbEpisode.name)
          ? tmdbEpisode.name
          : episode.name,
      overview: episode.overview.trim()
        ? episode.overview
        : tmdbEpisode.overview,
      still_path: tmdbEpisode.still_path ?? episode.still_path,
      runtime: episode.runtime ?? tmdbEpisode.runtime,
      air_date: episode.air_date.trim()
        ? episode.air_date
        : tmdbEpisode.air_date,
      vote_average:
        (tmdbEpisode.vote_average ?? 0) > 0
          ? tmdbEpisode.vote_average
          : episode.vote_average,
      vote_count:
        (tmdbEpisode.vote_count ?? 0) > 0
          ? tmdbEpisode.vote_count
          : episode.vote_count,
    };
  });

export const countAnilistSegmentsInDisplayEpisodes = (
  episodes: readonly Episode[],
): number => {
  const ids = new Set<number>();
  for (const episode of episodes) {
    if (typeof episode.sourceAnilistId !== "number") continue;
    if (episode.isSpecial) continue;
    ids.add(episode.sourceAnilistId);
  }
  return ids.size;
};

export const isAppendixOnlyFranchiseSeason = (
  media:
    | {
        format?: string | null;
      }
    | undefined,
): boolean => isSpecialAnimeFormat(media?.format);

/**
 * Picker order: regular cours, then each special group (finale chain, then
 * leftover TMDB season-0 specials) as its own trailing season.
 */
export const displayFranchiseSeasons = (
  seasons: readonly AnilistDisplayFranchiseSeason[],
  seasonsByAnilistId: ReadonlyMap<number, { format?: string | null }>,
  specialGroups: readonly SpecialSeasonGroup[] = [],
): AnilistDisplayFranchiseSeason[] => {
  const visible: AnilistDisplayFranchiseSeason[] = seasons
    .filter(
      (season) =>
        !isAppendixOnlyFranchiseSeason(
          seasonsByAnilistId.get(season.anilistId),
        ),
    )
    .map(({ anilistId, seasonNumber }) => ({ anilistId, seasonNumber }));
  if (visible.length === 0) {
    return seasons.map(({ anilistId, seasonNumber }) => ({
      anilistId,
      seasonNumber,
    }));
  }

  let nextSeasonNumber =
    Math.max(...visible.map((season) => season.seasonNumber)) + 1;
  for (const specialGroup of specialGroups) {
    const anilistId = specialGroup.anilistIds[0];
    if (anilistId === undefined) continue;
    visible.push({ anilistId, seasonNumber: nextSeasonNumber, specialGroup });
    nextSeasonNumber += 1;
  }

  return visible;
};

export const assembleAnilistDisplaySeasonDetails = (input: {
  seasonNumber: number;
  season: Season;
  episodes: Episode[];
}): SeasonDetails => ({
  id: input.season.id,
  name: input.season.name,
  overview: input.season.overview,
  season_number: input.seasonNumber,
  episodes: input.episodes,
});
