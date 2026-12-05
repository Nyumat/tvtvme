import {
  cleanAniListDescription,
  getAniListPoster,
  getAniListTitle,
  type AniListMedia,
} from "@/lib/anilist-shared";
import {
  fetchAniListGraphql,
  isAnilistUnavailableError,
  isAniListNotFound,
} from "@/lib/anilist-graphql";
import {
  anilistMediaCacheTag,
  getCachedTmdbResponse,
} from "@/lib/server/tmdb-response-cache";
import { getCoalescingMemoryCache } from "@/lib/cache/coalescing-memory-cache";
import {
  buildResolvedAniListTvShowFromFribb,
  buildResolvedAniListTvShowFromTmdb,
  buildResolvedAniListTvShowWithFallback,
  fetchAnilistSeasonDetailsFromTmdb,
  fetchTmdbSeasonShell,
  fetchTmdbTvShowShell,
  hydrateMissingAniListTvMedia,
  resolveAniListFranchiseWithTmdbFallback,
  resolveFribbBackedFranchise,
} from "@/lib/anilist-tv-fallback";
import { buildAniListTvMediaStubFromTmdb } from "@/lib/anilist-tv-stub";
import {
  stripSeasonSuffix,
  type AniListFranchise,
} from "@/lib/anilist-franchise";
import {
  buildAnilistTvDetailHref,
  fromAnilistTvRouteId,
  isAnilistTvRouteId,
  isBareAnilistRouteId,
  toAnilistTvRouteSlug,
} from "@/lib/anilist-route-id";
import type { MediaAboveFoldDetail } from "@/lib/media-above-fold";
import { extractVideoRowsFromMediaVideos } from "@/lib/select-primary-trailer-video";
import type {
  Actor,
  CreditsReponse as Credits,
  Episode,
  Season,
  SeasonDetails,
  TvShow,
  TvShowDetails,
} from "@/lib/domain/typings";
import type { ListResponse } from "@/tmdb/api";
import { withoutHiddenMediaResults } from "@/lib/catalog/hidden-catalog-listing";
import { tmdb } from "@/tmdb/api";
import {
  groupFranchiseSeasonsByTmdb,
  collapseSeasonSummariesForTmdb,
  entrySeasonMetadata,
  type SeasonEpisodeSource,
  type TmdbGroupedFranchiseSeason,
} from "@/lib/anilist-franchise-display";
import { mergeBundledSeasonSegments } from "@/lib/anime/season-segment-merge";
import { buildEpisodesFromMappingSegmentsPreservingSpecials } from "@/lib/anime/tmdb-anilist-map";
import {
  anilistEpisodeForAbsoluteSeason,
  mappingSegmentsUseAbsoluteNumbers,
  seasonNumbersForGroupedDisplay,
} from "@/lib/anime/grouped-tmdb-season-plan";
import { anibridgeTmdbSeasonKey } from "@/lib/anime/anibridge-season-segments";
import { mapEpisodeAcrossRanges } from "@/lib/anime/mapping-ranges";
import { overlayTmdbZeroSeasonSpecials } from "@/lib/anime/tmdb-zero-season-overlay";
import { getAniBridgeMappings } from "@/lib/anime/anibridge-mappings";
import {
  assembleAnilistDisplaySeasonDetails,
  buildAnilistDisplaySeasonEpisodes,
  collectTmdbSeasonsForAnilistEntry,
  displayFranchiseSeasons,
  overlayTmdbEpisodeMetadata,
} from "@/lib/anime/anilist-display-seasons";
import type { AniBridgeSeasonMappings } from "@/lib/anime/anibridge-season-segments";
import {
  enrichAnilistTvDetailsWithTmdb,
  resolveAnilistTmdbTvIdForEnrichment,
} from "@/lib/anilist-tv-tmdb-enrich";
import {
  getFribbAnimeList,
  getFribbMapping,
  type FribbAnimeRow,
} from "@/lib/fribb-mapping";
import {
  deriveSpecialGroupLabel,
  isSpecialAnimeFormat,
  resolveSpecialSeasonGroups,
  tmdbZeroSeasonCoordsForAnilist,
  type SpecialSeasonGroup,
} from "@/lib/anime/special-seasons";
import { cache } from "react";

const ANILIST_FETCH_TIMEOUT_MS = 12_000;
/** Persistent cache TTL for AniList media lookups (matches TMDB response cache). */
const ANILIST_MEDIA_REVALIDATE_SECONDS = 60 * 60;

type AniListCharacterEdge = {
  role?: string | null;
  node?: {
    id: number;
    name?: { full?: string | null } | null;
    image?: { large?: string | null } | null;
  } | null;
};

type AniListRelationEdge = {
  relationType?: string | null;
  node?: {
    id: number;
    type?: string | null;
    format?: string | null;
    title?: {
      romaji?: string | null;
      english?: string | null;
    } | null;
    coverImage?: { large?: string | null } | null;
    averageScore?: number | null;
    startDate?: { year?: number | null } | null;
  } | null;
};

type AiringNode = {
  episode?: number | null;
  airingAt?: number | null;
};

export type AniListTvMedia = {
  id: number;
  type: "ANIME";
  isAdult?: boolean | null;
  title: {
    romaji?: string | null;
    english?: string | null;
    native?: string | null;
  };
  description?: string | null;
  coverImage?: {
    large?: string | null;
    extraLarge?: string | null;
  } | null;
  bannerImage?: string | null;
  genres?: string[] | null;
  averageScore?: number | null;
  popularity?: number | null;
  favourites?: number | null;
  episodes?: number | null;
  duration?: number | null;
  status?: string | null;
  format?: string | null;
  season?: string | null;
  seasonYear?: number | null;
  trailer?: {
    id?: string | null;
    site?: string | null;
  } | null;
  startDate?: {
    year?: number | null;
    month?: number | null;
    day?: number | null;
  } | null;
  nextAiringEpisode?: {
    episode?: number | null;
    airingAt?: number | null;
  } | null;
  airingSchedule?: {
    nodes?: AiringNode[] | null;
  } | null;
  characters?: {
    edges?: AniListCharacterEdge[] | null;
  } | null;
  relations?: {
    edges?: AniListRelationEdge[] | null;
  } | null;
};

export type ResolvedAniListTvShow = {
  routeSlug: string;
  franchise: AniListFranchise;
  seasonsByAnilistId: Map<number, AniListTvMedia>;
  root: AniListTvMedia;
  entry: AniListTvMedia;
};

const ANILIST_TV_DETAIL_QUERY = `
  query AniListTvDetail($id: Int) {
    Media(id: $id, type: ANIME) {
      id
      type
      isAdult
      title {
        romaji
        english
        native
      }
      description(asHtml: false)
      coverImage {
        large
        extraLarge
      }
      bannerImage
      genres
      averageScore
      popularity
      favourites
      episodes
      duration
      status
      format
      season
      seasonYear
      trailer {
        id
        site
      }
      startDate {
        year
        month
        day
      }
      nextAiringEpisode {
        episode
        airingAt
      }
      airingSchedule(perPage: 50) {
        nodes {
          episode
          airingAt
        }
      }
      characters(perPage: 24, sort: ROLE) {
        edges {
          role
          node {
            id
            name {
              full
            }
            image {
              large
            }
          }
        }
      }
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
            coverImage {
              large
            }
            averageScore
            startDate {
              year
            }
          }
        }
      }
    }
  }
`;

const ANILIST_TV_DETAIL_SLIM_QUERY = `
  query AniListTvDetailSlim($id: Int) {
    Media(id: $id, type: ANIME) {
      id
      type
      isAdult
      title {
        romaji
        english
        native
      }
      description(asHtml: false)
      coverImage {
        large
        extraLarge
      }
      bannerImage
      genres
      averageScore
      popularity
      favourites
      episodes
      duration
      status
      format
      season
      seasonYear
      trailer {
        id
        site
      }
      startDate {
        year
        month
        day
      }
      nextAiringEpisode {
        episode
        airingAt
      }
    }
  }
`;

const asAniListMedia = (media: AniListTvMedia): AniListMedia =>
  media as AniListMedia;

const mapAniListTrailerToVideos = (
  media: AniListTvMedia,
): Array<{
  type: string;
  key: string;
  site: string;
  name: string;
  official: boolean;
}> => {
  const site = media.trailer?.site?.trim().toLowerCase();
  const key = media.trailer?.id?.trim();
  if (!key || (site && site !== "youtube")) {
    return [];
  }

  return [
    {
      type: "Trailer",
      key,
      site: "YouTube",
      name: "Official Trailer",
      official: true,
    },
  ];
};

const toAirDate = (media: AniListTvMedia) => {
  const { year, month, day } = media.startDate ?? {};
  if (!year || !month || !day) return "";
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

const airingTimestampToDate = (airingAt?: number | null) => {
  if (!airingAt) return "";
  return new Date(airingAt * 1000).toISOString().slice(0, 10);
};

export const mapAniListStatus = (status?: string | null) => {
  switch (status) {
    case "RELEASING":
      return "Returning Series";
    case "FINISHED":
      return "Ended";
    case "NOT_YET_RELEASED":
      return "Planned";
    case "CANCELLED":
      return "Canceled";
    case "HIATUS":
      return "On Hiatus";
    default:
      return status ?? "Unknown";
  }
};

export const collectEpisodeNumbers = (media: AniListTvMedia): number[] => {
  const numbers = new Set<number>();

  if (typeof media.episodes === "number" && media.episodes > 0) {
    for (let episode = 1; episode <= media.episodes; episode += 1) {
      numbers.add(episode);
    }
  }

  for (const node of media.airingSchedule?.nodes ?? []) {
    if (typeof node.episode === "number" && node.episode > 0) {
      numbers.add(node.episode);
    }
  }

  if (typeof media.nextAiringEpisode?.episode === "number") {
    numbers.add(media.nextAiringEpisode.episode);
    for (
      let episode = 1;
      episode < media.nextAiringEpisode.episode;
      episode += 1
    ) {
      numbers.add(episode);
    }
  }

  if (numbers.size === 0 && media.format === "MOVIE") {
    numbers.add(1);
  }

  if (numbers.size === 0 && media.format === "SPECIAL") {
    numbers.add(1);
  }

  return [...numbers].sort((a, b) => a - b);
};

/** Franchise sequel entries with no aired episodes yet (e.g. announced seasons). */
export const isBrowsableFranchiseSeason = (
  media: AniListTvMedia | null | undefined,
): boolean => media != null && collectEpisodeNumbers(media).length > 0;

const buildEpisodes = (media: AniListTvMedia): Episode[] => {
  const episodeNumbers = collectEpisodeNumbers(media);
  if (episodeNumbers.length === 0) return [];

  const runtime =
    typeof media.duration === "number" && media.duration > 0
      ? media.duration
      : null;
  const defaultAirDate = toAirDate(media);
  const airingDates = new Map<number, string>();

  for (const node of media.airingSchedule?.nodes ?? []) {
    if (typeof node.episode === "number" && node.episode > 0) {
      airingDates.set(
        node.episode,
        airingTimestampToDate(node.airingAt) || defaultAirDate,
      );
    }
  }

  return episodeNumbers.map((episodeNumber) => ({
    id: media.id * 10_000 + episodeNumber,
    name:
      episodeNumbers.length === 1 && media.format === "SPECIAL"
        ? getAniListTitle(asAniListMedia(media))
        : `Episode ${episodeNumber}`,
    overview: "",
    episode_number: episodeNumber,
    air_date: airingDates.get(episodeNumber) ?? defaultAirDate,
    still_path: null,
    runtime,
    vote_average: 0,
    vote_count: 0,
    sourceAnilistId: media.id,
    sourceEpisodeNumber: episodeNumber,
  }));
};

const maxTmdbEpisodeNumber = (
  episodes: readonly Episode[] | undefined,
): number | null => {
  if (!episodes?.length) return null;

  let max = 0;
  for (const episode of episodes) {
    if (
      typeof episode.episode_number === "number" &&
      episode.episode_number > max
    ) {
      max = episode.episode_number;
    }
  }
  return max > 0 ? max : episodes.length;
};

const buildEpisodesForSeasonSource = (media: SeasonEpisodeSource): Episode[] =>
  buildEpisodes(media as AniListTvMedia);

const buildFranchiseSeasonSummaries = (
  resolved: ResolvedAniListTvShow,
  specialGroups: readonly SpecialSeasonGroup[] = [],
): Season[] => {
  const visible = displayFranchiseSeasons(
    resolved.franchise.seasons,
    resolved.seasonsByAnilistId,
    specialGroups,
  );
  const browsable = visible.filter(({ anilistId, specialGroup }) => {
    if (specialGroup) return true;
    const media = resolved.seasonsByAnilistId.get(anilistId);
    return !media || isBrowsableFranchiseSeason(media);
  });
  // Never hide every season: keep the full list when nothing has aired yet.
  const shown = browsable.some(({ specialGroup }) => !specialGroup)
    ? browsable
    : visible;
  return shown.map(({ anilistId, seasonNumber, specialGroup }) => {
    const media = resolved.seasonsByAnilistId.get(anilistId);
    const season = buildSeason(
      (media ?? resolved.entry) as AniListTvMedia,
      seasonNumber,
    );
    if (!specialGroup) return season;
    return {
      ...season,
      id: anilistId,
      name: specialGroup.label ?? "Specials",
      overview: media ? season.overview : "",
    };
  });
};

const tmdbZeroSeasonTitles = async (
  tmdbShowId: number,
  mappings: AniBridgeSeasonMappings,
  anilistIds: readonly number[],
): Promise<string[]> => {
  const shell = await fetchTmdbSeasonShell(tmdbShowId, 0).catch(() => null);
  if (!shell) return [];
  return anilistIds.flatMap((anilistId) =>
    tmdbZeroSeasonCoordsForAnilist(mappings, tmdbShowId, anilistId).flatMap(
      (coord) =>
        shell.episodes
          .filter(
            (episode) => episode.episode_number === coord.tmdbEpisodeNumber,
          )
          .map((episode) => episode.name),
    ),
  );
};

/** Finale chain + leftover TMDB season-0 specials, derived per show. */
const getSpecialSeasonGroups = cache(
  async (resolved: ResolvedAniListTvShow): Promise<SpecialSeasonGroup[]> => {
    const tmdbShowId = await resolveAnilistTmdbTvIdForEnrichment(
      resolved.entry.id,
    ).catch(() => null);
    if (!tmdbShowId) return [];

    const [mappings, fribbRows] = await Promise.all([
      getAniBridgeMappings(),
      getFribbAnimeList(),
    ]);
    const courIds = displayFranchiseSeasons(
      resolved.franchise.seasons,
      resolved.seasonsByAnilistId,
    ).map((season) => season.anilistId);
    const groups = resolveSpecialSeasonGroups(
      {
        mappings,
        fribbRows,
        tmdbShowId,
        mediaById: resolved.seasonsByAnilistId,
      },
      courIds,
    );

    return Promise.all(
      groups.map(async (group) => {
        if (group.label) return group;
        const tailCour = resolved.seasonsByAnilistId.get(courIds.at(-1) ?? 0);
        const label = deriveSpecialGroupLabel(
          [await tmdbZeroSeasonTitles(tmdbShowId, mappings, group.anilistIds)],
          [tailCour?.title.english, tailCour?.title.romaji],
        );
        return { ...group, label: label ?? "Finale" };
      }),
    );
  },
);

const buildSeason = (media: AniListTvMedia, seasonNumber: number): Season => {
  const episodeCount = collectEpisodeNumbers(media).length;
  const poster = getAniListPoster(asAniListMedia(media)) ?? null;
  const seasonLabel =
    seasonNumber === 1 && episodeCount <= 1 && media.format === "MOVIE"
      ? "Movie"
      : `Season ${seasonNumber}`;

  return {
    id: media.id,
    name: seasonLabel,
    season_number: seasonNumber,
    episode_count: episodeCount,
    air_date: toAirDate(media) || null,
    overview: cleanAniListDescription(media.description),
    poster_path: poster,
  };
};

const mapCharactersToCast = (media: AniListTvMedia): Actor[] => {
  const cast: Actor[] = [];

  for (const edge of media.characters?.edges ?? []) {
    const node = edge.node;
    if (!node?.id || !node.name?.full) continue;

    cast.push({
      id: node.id,
      name: node.name.full,
      character: edge.role ?? "Main",
      profile_path: node.image?.large ?? null,
      popularity: 0,
      href: null,
    });
  }

  return cast;
};

const mapTmdbCreditsToResponse = (
  raw: Awaited<ReturnType<typeof tmdb.tv.credits>>,
): Credits => ({
  id: raw.id,
  cast: raw.cast.map((person) => ({
    id: person.id,
    name: person.name,
    character: person.character ?? "",
    profile_path: person.profile_path,
    popularity: person.popularity ?? 0,
  })),
  crew: raw.crew.map((person) => ({
    id: person.id,
    name: person.name,
    character: person.job ?? "",
    profile_path: person.profile_path,
    popularity: person.popularity ?? 0,
  })),
});

const mapRelationToTvShow = (edge: AniListRelationEdge): TvShow | null => {
  const node = edge.node;
  if (!node || node.type !== "ANIME" || !node.id) return null;

  const title =
    node.title?.english?.trim() || node.title?.romaji?.trim() || "Untitled";

  return {
    id: node.id,
    name: title,
    original_name: node.title?.romaji ?? title,
    overview: "",
    poster_path: node.coverImage?.large ?? null,
    backdrop_path: node.coverImage?.large ?? null,
    first_air_date: node.startDate?.year ? `${node.startDate.year}-01-01` : "",
    genre_ids: [16],
    origin_country: ["JP"],
    original_language: "ja",
    popularity: 0,
    vote_average: node.averageScore ? node.averageScore / 10 : 0,
    vote_count: 0,
    href: buildAnilistTvDetailHref(node.id),
  } as TvShow & { href: string };
};

const getDisplayTitle = (root: AniListTvMedia, entry: AniListTvMedia) => {
  const rootTitle = getAniListTitle(asAniListMedia(root));
  const entryTitle = getAniListTitle(asAniListMedia(entry));
  return (
    stripSeasonSuffix(rootTitle) || stripSeasonSuffix(entryTitle) || entryTitle
  );
};

const getBackdrop = (root: AniListTvMedia, entry: AniListTvMedia) =>
  root.bannerImage ??
  entry.bannerImage ??
  getAniListPoster(asAniListMedia(root)) ??
  getAniListPoster(asAniListMedia(entry)) ??
  null;

const mapResolvedShowToDetails = (
  resolved: ResolvedAniListTvShow,
): TvShowDetails => {
  const { franchise, root, entry } = resolved;
  const displayTitle = getDisplayTitle(root, entry);
  const poster =
    getAniListPoster(asAniListMedia(root)) ??
    getAniListPoster(asAniListMedia(entry)) ??
    null;
  const backdrop = getBackdrop(root, entry);
  const seasons = buildFranchiseSeasonSummaries(resolved);
  const totalEpisodes = seasons.reduce(
    (sum, season) => sum + season.episode_count,
    0,
  );
  const genres = (root.genres ?? entry.genres ?? []).map((name, index) => ({
    id: 16_000 + index,
    name,
  }));
  const trailerVideos = (() => {
    const fromRoot = mapAniListTrailerToVideos(root);
    return fromRoot.length > 0 ? fromRoot : mapAniListTrailerToVideos(entry);
  })();

  return {
    id: franchise.rootAnilistId,
    name: displayTitle,
    original_name: root.title.romaji ?? entry.title.romaji ?? displayTitle,
    overview:
      cleanAniListDescription(root.description) ||
      cleanAniListDescription(entry.description),
    poster_path: poster,
    backdrop_path: backdrop,
    first_air_date: toAirDate(root) || toAirDate(entry),
    last_air_date: toAirDate(entry) || toAirDate(root),
    status: mapAniListStatus(entry.status ?? root.status),
    type: "Scripted",
    adult: root.isAdult === true || entry.isAdult === true,
    genre_ids: [16],
    genres,
    origin_country: ["JP"],
    original_language: "ja",
    popularity: entry.popularity ?? root.popularity ?? 0,
    vote_average: entry.averageScore
      ? entry.averageScore / 10
      : root.averageScore
        ? root.averageScore / 10
        : 0,
    vote_count: entry.favourites ?? root.favourites ?? entry.popularity ?? 0,
    number_of_seasons: seasons.filter((season) => season.season_number > 0)
      .length,
    number_of_episodes: totalEpisodes,
    episode_run_time:
      typeof entry.duration === "number" && entry.duration > 0
        ? [entry.duration]
        : typeof root.duration === "number" && root.duration > 0
          ? [root.duration]
          : [],
    seasons,
    networks: [],
    production_countries: [{ iso_3166_1: "JP", name: "Japan" }],
    created_by: [],
    content_ratings: { results: [] },
    videos: { results: trailerVideos },
    credits: {
      cast: mapCharactersToCast(root),
      crew: [],
    },
    recommendations: {
      results: (entry.relations?.edges ?? root.relations?.edges ?? [])
        .map(mapRelationToTvShow)
        .filter((show): show is TvShow => show !== null)
        .slice(0, 12),
    },
    similar: { results: [] },
    reviews: { results: [], page: 1, total_pages: 0, total_results: 0 },
  } as TvShowDetails;
};

const mapToAboveFoldDetail = (
  details: TvShowDetails,
): MediaAboveFoldDetail => ({
  ...details,
  media_type: "tv",
  title: details.name,
  content_rating: details.adult ? "TV-MA" : null,
  videos: extractVideoRowsFromMediaVideos(details.videos),
});

const readAniListTvMedia = async (
  query: string,
  anilistId: number,
): Promise<{ media: AniListTvMedia | null; notFound: boolean }> => {
  const payload = await fetchAniListGraphql<{ Media?: AniListTvMedia | null }>(
    { query, variables: { id: anilistId } },
    { timeoutMs: ANILIST_FETCH_TIMEOUT_MS },
  );

  if (payload.data?.Media) {
    return { media: payload.data.Media, notFound: false };
  }

  return {
    media: null,
    notFound: isAniListNotFound(payload.status, payload.errors),
  };
};

const fetchAniListTvMediaUncached = async (
  anilistId: number,
): Promise<AniListTvMedia | null> => {
  try {
    const full = await readAniListTvMedia(ANILIST_TV_DETAIL_QUERY, anilistId);
    if (full.media || full.notFound) {
      return full.media;
    }

    const slim = await readAniListTvMedia(
      ANILIST_TV_DETAIL_SLIM_QUERY,
      anilistId,
    );
    return slim.media;
  } catch (error) {
    if (isAnilistUnavailableError(error)) {
      return null;
    }
    throw error;
  }
};

const resolveSpecialSequelAppendixIds = async (
  tailMedia: AniListTvMedia,
): Promise<number[]> => {
  const appendix: number[] = [];
  let current: AniListTvMedia | null = tailMedia;

  for (let depth = 0; depth < 3 && current; depth += 1) {
    const sequelNode = current.relations?.edges?.find(
      (edge) =>
        edge.relationType === "SEQUEL" &&
        edge.node?.type === "ANIME" &&
        edge.node.format === "SPECIAL" &&
        typeof edge.node.id === "number" &&
        edge.node.id > 0,
    )?.node;
    if (!sequelNode?.id) break;

    appendix.push(sequelNode.id);
    current = await getCachedAnilistTvMedia(sequelNode.id);
  }

  return appendix;
};

const appendSpecialSequelIdsToGroupedSeasons = async (
  groupedSeasons: readonly TmdbGroupedFranchiseSeason[],
  seasonsByAnilistId: Map<number, AniListTvMedia>,
): Promise<TmdbGroupedFranchiseSeason[]> => {
  const expanded: TmdbGroupedFranchiseSeason[] = [];

  for (const groupedSeason of groupedSeasons) {
    const anilistIds = [...groupedSeason.anilistIds];
    const tailId = anilistIds[anilistIds.length - 1];
    const tailMedia = tailId ? seasonsByAnilistId.get(tailId) : undefined;
    if (tailMedia) {
      const sequelIds = await resolveSpecialSequelAppendixIds(tailMedia);
      for (const sequelId of sequelIds) {
        if (!anilistIds.includes(sequelId)) {
          anilistIds.push(sequelId);
        }
      }
    }
    expanded.push({ ...groupedSeason, anilistIds });
  }

  return expanded;
};

const shouldStubAppendixMedia = (
  anilistId: number,
  franchiseAnilistIds: ReadonlySet<number>,
  fribbRows: readonly FribbAnimeRow[],
): boolean => {
  if (franchiseAnilistIds.has(anilistId)) {
    return false;
  }
  const row = fribbRows.find((entry) => entry.anilist_id === anilistId);
  return (
    isSpecialAnimeFormat(row?.type) || (row?.episode_offset?.tmdb ?? 0) > 0
  );
};

const hydrateSplitCourAppendixMedia = async (
  groupedSeasons: readonly TmdbGroupedFranchiseSeason[],
  seasonsByAnilistId: Map<number, AniListTvMedia>,
  franchiseAnilistIds: ReadonlySet<number>,
): Promise<void> => {
  const missingIds = [
    ...new Set(
      groupedSeasons.flatMap((season) =>
        season.anilistIds.filter(
          (anilistId) => !seasonsByAnilistId.has(anilistId),
        ),
      ),
    ),
  ];

  if (missingIds.length === 0) return;

  const [mapping, fribbRows] = await Promise.all([
    getFribbMapping(),
    getFribbAnimeList(),
  ]);

  const loaded = await Promise.all(
    missingIds.map(async (anilistId) => {
      const media = await getCachedAnilistTvMedia(anilistId);
      return [anilistId, media] as const;
    }),
  );

  const needsStub = loaded.some(
    ([anilistId, media]) =>
      media === null &&
      shouldStubAppendixMedia(anilistId, franchiseAnilistIds, fribbRows),
  );

  let tmdbShow: Awaited<ReturnType<typeof fetchTmdbTvShowShell>> | null = null;
  if (needsStub) {
    const stubSeedId = loaded.find(
      ([anilistId, media]) =>
        media === null &&
        shouldStubAppendixMedia(anilistId, franchiseAnilistIds, fribbRows),
    )?.[0];
    const tmdbShowId = stubSeedId ? (mapping[stubSeedId]?.tv ?? null) : null;
    if (tmdbShowId) {
      tmdbShow = await fetchTmdbTvShowShell(tmdbShowId);
    }
  }

  for (const [anilistId, media] of loaded) {
    if (media) {
      seasonsByAnilistId.set(anilistId, media);
      continue;
    }

    if (
      !tmdbShow ||
      !shouldStubAppendixMedia(anilistId, franchiseAnilistIds, fribbRows)
    ) {
      continue;
    }

    const fribbRow = fribbRows.find((row) => row.anilist_id === anilistId);
    seasonsByAnilistId.set(
      anilistId,
      buildAniListTvMediaStubFromTmdb(anilistId, tmdbShow, fribbRow),
    );
  }
};

const resolveAniListTvShowUncached = async (
  entryAnilistId: number,
): Promise<ResolvedAniListTvShow | null> => {
  const franchise =
    await resolveAniListFranchiseWithTmdbFallback(entryAnilistId);
  const seasonMedia = await Promise.allSettled(
    franchise.seasons.map(async ({ anilistId }) => {
      const media = await getCachedAnilistTvMedia(anilistId);
      return [anilistId, media] as const;
    }),
  );

  const seasonsByAnilistId = new Map<number, AniListTvMedia>();
  for (const result of seasonMedia) {
    if (result.status !== "fulfilled") continue;
    const [anilistId, media] = result.value;
    if (media) {
      seasonsByAnilistId.set(anilistId, media);
    }
  }

  await hydrateMissingAniListTvMedia(franchise, seasonsByAnilistId);

  const entry = seasonsByAnilistId.get(franchise.entryAnilistId);
  if (!entry) {
    return buildResolvedAniListTvShowFromTmdb(entryAnilistId, franchise);
  }
  const root = seasonsByAnilistId.get(franchise.rootAnilistId) ?? entry;

  const fribbMapping = await getFribbMapping();
  const fribbRows = await getFribbAnimeList();
  const entryFribb = fribbMapping[entryAnilistId];
  const tmdbShowId = entryFribb?.tv ?? null;
  if (tmdbShowId) {
    const grouped =
      groupFranchiseSeasonsByTmdb(
        franchise.seasons,
        fribbMapping,
        tmdbShowId,
        fribbRows,
      ) ??
      franchise.seasons.map((season) => ({
        seasonNumber: season.seasonNumber,
        anilistIds: [season.anilistId],
      }));
    const expandedGroups = await appendSpecialSequelIdsToGroupedSeasons(
      grouped,
      seasonsByAnilistId,
    );
    const franchiseAnilistIds = new Set(
      franchise.seasons.map((season) => season.anilistId),
    );
    await hydrateSplitCourAppendixMedia(
      expandedGroups,
      seasonsByAnilistId,
      franchiseAnilistIds,
    );
  }

  return {
    routeSlug: toAnilistTvRouteSlug(franchise.rootAnilistId),
    franchise,
    seasonsByAnilistId,
    root,
    entry,
  };
};

export const getCachedAnilistTvMedia = cache((anilistId: number) =>
  getCachedTmdbResponse({
    cacheKey: `anilist:media:${anilistId}`,
    tags: [anilistMediaCacheTag(anilistId)],
    revalidateSeconds: ANILIST_MEDIA_REVALIDATE_SECONDS,
    // Only memoize real hits; an outage/not-found must be retried next request.
    cacheResult: (media) => media !== null,
    load: () => fetchAniListTvMediaUncached(anilistId),
  }),
);
const getCachedResolvedAniListTvShow = cache(resolveAniListTvShowUncached);

type AnilistRouteResolveOptions = {
  acceptBareNumeric?: boolean;
};

const resolveAnilistIdFromRoute = (
  routeId: string,
  options?: AnilistRouteResolveOptions,
): number | null => {
  if (isAnilistTvRouteId(routeId)) {
    return fromAnilistTvRouteId(routeId);
  }

  if (options?.acceptBareNumeric && isBareAnilistRouteId(routeId)) {
    return fromAnilistTvRouteId(routeId);
  }

  return null;
};

const requireResolvedAniListTvShow = async (
  routeId: string,
  options?: AnilistRouteResolveOptions,
) => {
  const anilistId = resolveAnilistIdFromRoute(routeId, {
    acceptBareNumeric: options?.acceptBareNumeric ?? true,
  });
  if (!anilistId) return null;

  const resolved = await getCachedResolvedAniListTvShow(anilistId);
  if (resolved) return resolved;

  return buildResolvedAniListTvShowWithFallback(anilistId);
};

/** One plan drives both the header summaries and the episode endpoints. No AniList I/O. */
const groupedDisplayPlan = cache(async (resolved: ResolvedAniListTvShow) => {
  const tmdbShowId = await resolveAnilistTmdbTvIdForEnrichment(
    resolved.entry.id,
  );
  if (!tmdbShowId) return null;
  const [mapping, fribbRows, mappings, tmdbShow] = await Promise.all([
    getFribbMapping(),
    getFribbAnimeList(),
    getAniBridgeMappings(),
    fetchTmdbTvShowShell(tmdbShowId),
  ]);
  const grouped =
    groupFranchiseSeasonsByTmdb(
      resolved.franchise.seasons,
      mapping,
      tmdbShowId,
      fribbRows,
    ) ?? [];
  const seasonNumbers = seasonNumbersForGroupedDisplay({
    shellSeasonNumbers: (tmdbShow?.seasons ?? []).map(
      (season) => season.season_number,
    ),
    groupedSeasonNumbers: grouped.map((group) => group.seasonNumber),
  });
  if (seasonNumbers.length === 0) return null;
  const regular = seasonNumbers.map((seasonNumber) => {
    const group = grouped.find((entry) => entry.seasonNumber === seasonNumber);
    const { segments } = mergeBundledSeasonSegments({
      mappings,
      fribbRows,
      tmdbShowId,
      seasonNumber,
    });
    return {
      seasonNumber,
      anilistIds: segments.length
        ? [...new Set(segments.map((segment) => segment.anilistMediaId))]
        : (group?.anilistIds ?? []),
      segments,
    };
  });
  const filed = new Set(regular.flatMap((group) => group.anilistIds));
  const specials = (await getSpecialSeasonGroups(resolved)).flatMap((group) =>
    group.anilistIds.filter((id) => !filed.has(id)),
  );
  const summaries = collapseSeasonSummariesForTmdb({
    franchiseSeasons: resolved.franchise.seasons,
    groupedSeasons: regular,
    seasonsByAnilistId: resolved.seasonsByAnilistId,
    buildSeason: (media, number) =>
      buildSeason(media as AniListTvMedia, number),
    tmdbSeasons: tmdbShow?.seasons,
  });
  // A dedicated specials tab uses TMDB season zero and never increases the header count.
  if (specials.length)
    summaries.push({
      id: 0,
      season_number: 0,
      name: "Specials",
      overview: "",
      air_date: null,
      poster_path: null,
      episode_count: specials.length,
    });
  return { tmdbShowId, mappings, fribbRows, regular, specials, summaries };
});

const buildGroupedSeasonDetails = async (
  resolved: ResolvedAniListTvShow,
  seasonNumber: number,
  plan: NonNullable<Awaited<ReturnType<typeof groupedDisplayPlan>>>,
): Promise<SeasonDetails | null> => {
  const group = plan.regular.find(
    (candidate) => candidate.seasonNumber === seasonNumber,
  );
  const summary = plan.summaries.find(
    (candidate) => candidate.season_number === seasonNumber,
  );
  if (!summary || (!group && seasonNumber !== 0)) return null;
  const shell = await fetchTmdbSeasonShell(plan.tmdbShowId, seasonNumber).catch(
    () => null,
  );
  const ids = group?.anilistIds ?? plan.specials;
  const media = resolved.seasonsByAnilistId.get(ids[0] ?? 0);
  const shellEpisodes = [...(shell?.episodes ?? [])].sort(
    (left, right) => left.episode_number - right.episode_number,
  );
  const tmdbEpisodeCount = maxTmdbEpisodeNumber(shellEpisodes);
  const useAbsoluteBlock =
    (group?.segments.length ?? 0) > 0 &&
    mappingSegmentsUseAbsoluteNumbers(
      group?.segments ?? [],
      tmdbEpisodeCount,
    ) &&
    shellEpisodes.length > 0;
  const raw = useAbsoluteBlock
    ? shellEpisodes.map((episode) => {
        const mapped = anilistEpisodeForAbsoluteSeason(
          group?.segments ?? [],
          episode.episode_number,
        );
        return {
          ...episode,
          sourceAnilistId: mapped?.anilistId,
          sourceEpisodeNumber: mapped?.absoluteEpisode,
          sourceTmdbSeasonNumber: seasonNumber,
          sourceTmdbEpisodeNumber: episode.episode_number,
        };
      })
    : group?.segments.length
      ? buildEpisodesFromMappingSegmentsPreservingSpecials(group.segments, {
          maxEpisodeNumber: tmdbEpisodeCount,
          runtime: media?.duration,
        }).map((episode) => {
          const ranges =
            plan.mappings[
              anibridgeTmdbSeasonKey(plan.tmdbShowId, seasonNumber)
            ]?.[`anilist:${episode.sourceAnilistId}`];
          return {
            ...episode,
            isSpecial: group.segments.some(
              (segment) =>
                segment.isSpecial &&
                segment.anilistMediaId === episode.sourceAnilistId &&
                episode.episode_number >= segment.startEpisode &&
                episode.episode_number <= segment.endEpisode,
            ),
            sourceEpisodeNumber: ranges
              ? (mapEpisodeAcrossRanges(episode.episode_number, ranges) ??
                episode.sourceEpisodeNumber)
              : episode.sourceEpisodeNumber,
            sourceTmdbSeasonNumber: seasonNumber,
            sourceTmdbEpisodeNumber: episode.episode_number,
          };
        })
      : seasonNumber > 0 && shellEpisodes.length > 0
        ? shellEpisodes.map((episode) => ({
            ...episode,
            sourceTmdbSeasonNumber: seasonNumber,
            sourceTmdbEpisodeNumber: episode.episode_number,
          }))
        : ids.flatMap((anilistId) =>
            buildAnilistDisplaySeasonEpisodes({
              anilistId,
              tmdbShowId: plan.tmdbShowId,
              mappings: plan.mappings,
              fribbRows: plan.fribbRows,
              franchiseSeasons: resolved.franchise.seasons,
              seasonsByAnilistId: resolved.seasonsByAnilistId,
              buildEpisodes: buildEpisodesForSeasonSource,
              ...(seasonNumber === 0
                ? {
                    specialGroup: {
                      kind: "specials" as const,
                      anilistIds: [anilistId],
                      label: "Specials",
                    },
                  }
                : {}),
            }),
          );
  let episodes = overlayTmdbEpisodeMetadata(
    raw,
    new Map([[seasonNumber, shell?.episodes ?? []]]),
  );
  if (episodes.some((episode) => episode.isSpecial)) {
    const zero =
      seasonNumber === 0
        ? shell
        : await fetchTmdbSeasonShell(plan.tmdbShowId, 0).catch(() => null);
    episodes = overlayTmdbZeroSeasonSpecials(episodes, zero?.episodes, plan);
  }
  if (seasonNumber === 0)
    episodes = episodes.map((episode, index) => ({
      ...episode,
      episode_number: index + 1,
    }));
  const entryMetadata = Object.fromEntries(
    ids.map((id) => [
      id,
      entrySeasonMetadata(
        {
          description: cleanAniListDescription(
            resolved.seasonsByAnilistId.get(id)?.description,
          ),
        },
        episodes.filter((episode) => episode.sourceAnilistId === id),
      ),
    ]),
  );
  return {
    ...assembleAnilistDisplaySeasonDetails({
      seasonNumber,
      season: {
        ...summary,
        overview:
          cleanAniListDescription(media?.description) ||
          shell?.overview ||
          summary.overview,
      },
      episodes,
    }),
    entryMetadata,
  } as SeasonDetails & { entryMetadata: typeof entryMetadata };
};

const buildDisplaySeasonDetails = async (
  resolved: ResolvedAniListTvShow,
  franchiseSeasonNumber: number,
): Promise<SeasonDetails | null> => {
  const plan = await groupedDisplayPlan(resolved);
  if (plan)
    return buildGroupedSeasonDetails(resolved, franchiseSeasonNumber, plan);
  const specialGroups = await getSpecialSeasonGroups(resolved);
  const visible = displayFranchiseSeasons(
    resolved.franchise.seasons,
    resolved.seasonsByAnilistId,
    specialGroups,
  );
  const franchiseSeason = visible.find(
    (season) => season.seasonNumber === franchiseSeasonNumber,
  );
  if (!franchiseSeason) return null;

  const media =
    resolved.seasonsByAnilistId.get(franchiseSeason.anilistId) ??
    resolved.entry;
  const tmdbShowId = await resolveAnilistTmdbTvIdForEnrichment(
    resolved.entry.id,
  );
  const [mappings, fribbRows] = tmdbShowId
    ? await Promise.all([getAniBridgeMappings(), getFribbAnimeList()])
    : [{} as Awaited<ReturnType<typeof getAniBridgeMappings>>, [] as const];

  const tmdbSeasons = !tmdbShowId
    ? []
    : franchiseSeason.specialGroup
      ? [0]
      : collectTmdbSeasonsForAnilistEntry(
          mappings,
          tmdbShowId,
          franchiseSeason.anilistId,
          fribbRows,
        );

  const shells = tmdbShowId
    ? await Promise.all(
        tmdbSeasons.map(async (seasonNumber) => {
          const shell = await fetchTmdbSeasonShell(
            tmdbShowId,
            seasonNumber,
          ).catch(() => null);
          return [seasonNumber, shell] as const;
        }),
      )
    : [];

  const maxEpisodeByTmdbSeason = new Map<number, number | null>();
  const tmdbEpisodesBySeason = new Map<number, Episode[]>();
  for (const [seasonNumber, shell] of shells) {
    maxEpisodeByTmdbSeason.set(
      seasonNumber,
      maxTmdbEpisodeNumber(shell?.episodes),
    );
    if (shell?.episodes?.length) {
      tmdbEpisodesBySeason.set(seasonNumber, shell.episodes);
    }
  }

  const runtime =
    typeof media.duration === "number" && media.duration > 0
      ? media.duration
      : null;

  const episodes = overlayTmdbEpisodeMetadata(
    buildAnilistDisplaySeasonEpisodes({
      anilistId: franchiseSeason.anilistId,
      specialGroup: franchiseSeason.specialGroup,
      tmdbShowId,
      mappings,
      fribbRows,
      franchiseSeasons: visible,
      seasonsByAnilistId: resolved.seasonsByAnilistId,
      buildEpisodes: buildEpisodesForSeasonSource,
      maxEpisodeByTmdbSeason,
      runtime,
    }),
    tmdbEpisodesBySeason,
  );

  const seasonSummary = buildFranchiseSeasonSummaries(
    resolved,
    specialGroups,
  ).find((season) => season.season_number === franchiseSeasonNumber);

  return assembleAnilistDisplaySeasonDetails({
    seasonNumber: franchiseSeasonNumber,
    season: seasonSummary ?? buildSeason(media, franchiseSeasonNumber),
    episodes,
  });
};

const applyBundledDisplayEpisodeCounts = async (
  details: TvShowDetails,
  resolved: ResolvedAniListTvShow,
): Promise<TvShowDetails> => {
  if (!details.seasons?.length) return details;

  const tmdbShowId = await resolveAnilistTmdbTvIdForEnrichment(
    resolved.entry.id,
  );
  if (!tmdbShowId) return details;

  const [mappings, fribbRows, specialGroups] = await Promise.all([
    getAniBridgeMappings(),
    getFribbAnimeList(),
    getSpecialSeasonGroups(resolved),
  ]);
  const visible = displayFranchiseSeasons(
    resolved.franchise.seasons,
    resolved.seasonsByAnilistId,
    specialGroups,
  );
  if (visible.length === 0) return details;
  const summaries = buildFranchiseSeasonSummaries(resolved, specialGroups);

  let courEpisodeTotal = 0;
  const seasons = visible.flatMap((franchiseSeason) => {
    const summary = summaries.find(
      (season) => season.season_number === franchiseSeason.seasonNumber,
    );
    if (!summary) return [];

    const episodes = buildAnilistDisplaySeasonEpisodes({
      anilistId: franchiseSeason.anilistId,
      specialGroup: franchiseSeason.specialGroup,
      tmdbShowId,
      mappings,
      fribbRows,
      franchiseSeasons: visible,
      seasonsByAnilistId: resolved.seasonsByAnilistId,
      buildEpisodes: buildEpisodesForSeasonSource,
    });
    if (episodes.length === 0) return [summary];

    courEpisodeTotal += episodes.filter((episode) => !episode.isSpecial).length;

    return [{ ...summary, episode_count: episodes.length }];
  });

  if (courEpisodeTotal === 0) return details;

  return {
    ...details,
    seasons,
    number_of_seasons: seasons.filter((season) => season.season_number > 0)
      .length,
    number_of_episodes: courEpisodeTotal,
  };
};

const buildEnrichedAnilistTvShowDetails = async (
  resolved: ResolvedAniListTvShow,
) => {
  const base = mapResolvedShowToDetails(resolved);
  const plan = await groupedDisplayPlan(resolved);
  if (plan) {
    const seasons: Season[] = [];
    for (const summary of plan.summaries) {
      const loaded = await buildGroupedSeasonDetails(
        resolved,
        summary.season_number,
        plan,
      );
      const metadata = entrySeasonMetadata({}, loaded?.episodes ?? []);
      seasons.push({
        ...summary,
        overview: loaded?.overview || summary.overview,
        air_date: metadata.air_date ?? summary.air_date,
        episode_count: loaded?.episodes.length || summary.episode_count,
      });
    }
    return enrichAnilistTvDetailsWithTmdb(
      {
        ...base,
        seasons,
        first_air_date:
          seasons.find((season) => season.season_number === 1)?.air_date ??
          base.first_air_date,
        number_of_seasons: seasons.filter((season) => season.season_number > 0)
          .length,
        number_of_episodes: seasons
          .filter((season) => season.season_number > 0)
          .reduce((total, season) => total + season.episode_count, 0),
      },
      resolved,
    );
  }
  const counted = await applyBundledDisplayEpisodeCounts(base, resolved);
  return enrichAnilistTvDetailsWithTmdb(counted, resolved);
};

const resolveAnilistIdForRoute = (
  routeId: string,
  options?: AnilistRouteResolveOptions,
): number | null =>
  resolveAnilistIdFromRoute(routeId, {
    acceptBareNumeric: options?.acceptBareNumeric ?? true,
  });

const tryBuildEnrichedFromFribb = async (
  routeId: string,
  options?: AnilistRouteResolveOptions,
): Promise<TvShowDetails | null> => {
  const anilistId = resolveAnilistIdForRoute(routeId, options);
  if (!anilistId) {
    return null;
  }

  const resolved = await buildResolvedAniListTvShowFromFribb(anilistId);
  if (!resolved) {
    return null;
  }

  return buildEnrichedAnilistTvShowDetails(resolved);
};

/**
 * Cross-request cache for a fully resolved franchise. Season 1/2/… requests for
 * the same show arrive concurrently and each used to re-resolve the whole
 * franchise (Fribb + AniList + TMDB shells); coalescing means the first request
 * does the work and the rest await it.
 */
const resolvedAniListShowCache = getCoalescingMemoryCache(
  "anilist-resolved-show",
  { ttlMs: 30 * 60 * 1000, maxEntries: 200 },
);

const resolveResolvedAniListTvShowFribbFirst = async (
  routeId: string,
  options?: AnilistRouteResolveOptions,
): Promise<ResolvedAniListTvShow | null> => {
  const anilistId = resolveAnilistIdForRoute(routeId, options);
  if (!anilistId) {
    return null;
  }

  return resolvedAniListShowCache.load(`show:${anilistId}`, async () => {
    const fribbResolved = await buildResolvedAniListTvShowFromFribb(anilistId);
    if (fribbResolved) {
      return fribbResolved;
    }

    return requireResolvedAniListTvShow(routeId, options);
  });
};

export const getCachedAnilistTvAboveFoldDetail = async (
  routeId: string,
  options?: AnilistRouteResolveOptions,
) => {
  const fribbFirst = await tryBuildEnrichedFromFribb(routeId, options);
  if (fribbFirst) {
    return mapToAboveFoldDetail(fribbFirst);
  }

  try {
    const resolved = await requireResolvedAniListTvShow(routeId, options);
    if (!resolved) return null;
    const details = await buildEnrichedAnilistTvShowDetails(resolved);
    return mapToAboveFoldDetail(details);
  } catch (error) {
    if (!isAnilistUnavailableError(error)) throw error;
    const anilistId = resolveAnilistIdForRoute(routeId, options);
    if (!anilistId) return null;
    const resolved = await buildResolvedAniListTvShowWithFallback(anilistId);
    if (!resolved) return null;
    const details = await buildEnrichedAnilistTvShowDetails(resolved);
    return mapToAboveFoldDetail(details);
  }
};

const loadCachedAnilistTvShowDetail = async (
  routeId: string,
  acceptBareNumeric: boolean,
) => {
  const options = { acceptBareNumeric };
  const fribbFirst = await tryBuildEnrichedFromFribb(routeId, options);
  if (fribbFirst) {
    return fribbFirst;
  }

  try {
    const resolved = await requireResolvedAniListTvShow(routeId, options);
    return resolved ? await buildEnrichedAnilistTvShowDetails(resolved) : null;
  } catch (error) {
    if (!isAnilistUnavailableError(error)) throw error;
    const anilistId = resolveAnilistIdForRoute(routeId, options);
    if (!anilistId) return null;
    const resolved = await buildResolvedAniListTvShowWithFallback(anilistId);
    return resolved ? await buildEnrichedAnilistTvShowDetails(resolved) : null;
  }
};

const getCachedAnilistTvShowDetailCached = cache(loadCachedAnilistTvShowDetail);

export const getCachedAnilistTvShowDetail = (
  routeId: string,
  options?: AnilistRouteResolveOptions,
) =>
  getCachedAnilistTvShowDetailCached(
    routeId,
    options?.acceptBareNumeric ?? true,
  );

export const getCachedAnilistTvSeasonDetails = async (
  routeId: string,
  seasonNumber: number,
  options?: AnilistRouteResolveOptions,
) => {
  // Mapped shows use TMDB season numbers; unmapped shows retain franchise indices.
  const anilistId = resolveAnilistIdFromRoute(routeId, {
    acceptBareNumeric: options?.acceptBareNumeric ?? true,
  });

  let resolved: ResolvedAniListTvShow | null = null;
  try {
    resolved = await resolveResolvedAniListTvShowFribbFirst(routeId, options);
  } catch (error) {
    if (!isAnilistUnavailableError(error)) throw error;
  }

  if (!resolved && anilistId) {
    resolved = await buildResolvedAniListTvShowWithFallback(anilistId);
  }

  if (!resolved) {
    if (!anilistId) return null;
    return fetchAnilistSeasonDetailsFromTmdb(anilistId, seasonNumber);
  }

  return buildDisplaySeasonDetails(resolved, seasonNumber);
};

export const getCachedAnilistTvAllSeasons = cache(
  async (
    routeId: string,
    options?: AnilistRouteResolveOptions,
  ): Promise<Record<number, SeasonDetails>> => {
    const anilistId = resolveAnilistIdFromRoute(routeId, {
      acceptBareNumeric: options?.acceptBareNumeric ?? true,
    });

    let resolved: ResolvedAniListTvShow | null = null;
    try {
      resolved = await resolveResolvedAniListTvShowFribbFirst(routeId, options);
    } catch (error) {
      if (!isAnilistUnavailableError(error)) throw error;
    }

    if (!resolved && anilistId) {
      resolved = await buildResolvedAniListTvShowWithFallback(anilistId);
    }

    if (!resolved) {
      if (!anilistId) return {};
      const allSeasons: Record<number, SeasonDetails> = {};
      const franchise =
        await resolveAniListFranchiseWithTmdbFallback(anilistId);
      for (const { seasonNumber } of franchise.seasons) {
        const season = await fetchAnilistSeasonDetailsFromTmdb(
          anilistId,
          seasonNumber,
        );
        if (season) {
          allSeasons[seasonNumber] = season;
        }
      }
      return allSeasons;
    }

    const plan = await groupedDisplayPlan(resolved);
    const visible = plan
      ? plan.summaries.map((season) => ({ seasonNumber: season.season_number }))
      : displayFranchiseSeasons(
          resolved.franchise.seasons,
          resolved.seasonsByAnilistId,
          await getSpecialSeasonGroups(resolved),
        );
    const allSeasons: Record<number, SeasonDetails> = {};
    for (const franchiseSeason of visible) {
      const season = await buildDisplaySeasonDetails(
        resolved,
        franchiseSeason.seasonNumber,
      );
      if (season) {
        allSeasons[franchiseSeason.seasonNumber] = season;
      }
    }
    return allSeasons;
  },
);

export const getCachedAnilistTvCredits = async (
  routeId: string,
  options?: AnilistRouteResolveOptions,
): Promise<Credits> => {
  const details = await getCachedAnilistTvShowDetail(routeId, options);
  const tmdbId = details?.mappedTmdbTvId;
  if (tmdbId) {
    try {
      return mapTmdbCreditsToResponse(
        await tmdb.tv.credits({ id: String(tmdbId) }),
      );
    } catch {
      // fall through to AniList character cast
    }
  }

  const resolved = await resolveResolvedAniListTvShowFribbFirst(
    routeId,
    options,
  );
  return {
    id: resolved?.franchise.rootAnilistId ?? fromAnilistTvRouteId(routeId),
    cast: resolved ? mapCharactersToCast(resolved.root) : [],
    crew: [],
  };
};

export const getCachedAnilistTvRecommendations = async (
  routeId: string,
  options?: AnilistRouteResolveOptions,
): Promise<ListResponse<TvShow>> => {
  const details = await getCachedAnilistTvShowDetail(routeId, options);
  const tmdbId = details?.mappedTmdbTvId;
  if (tmdbId) {
    try {
      return withoutHiddenMediaResults(
        await tmdb.tv.recommendations({ id: String(tmdbId), page: "1" }),
      );
    } catch {
      // fall through to relation-based recommendations on the detail payload
    }
  }

  const results = details?.recommendations?.results ?? [];

  return withoutHiddenMediaResults({
    page: 1,
    results,
    total_pages: 1,
    total_results: results.length,
  });
};

export const resolveAnilistSeasonAnilistId = async (
  routeId: string,
  seasonNumber: number,
): Promise<number | null> => {
  const resolved = await resolveResolvedAniListTvShowFribbFirst(routeId);
  if (!resolved) return null;

  return (
    displayFranchiseSeasons(
      resolved.franchise.seasons,
      resolved.seasonsByAnilistId,
      await getSpecialSeasonGroups(resolved),
    ).find((season) => season.seasonNumber === seasonNumber)?.anilistId ?? null
  );
};

export const getCanonicalAnilistTvRouteSlug = async (
  entryRouteId: string,
): Promise<string | null> => {
  const resolved = await resolveResolvedAniListTvShowFribbFirst(entryRouteId);
  return resolved?.routeSlug ?? null;
};

export const resolveCanonicalAnilistRoute = async (
  entryRouteId: string,
  options?: AnilistRouteResolveOptions,
) => {
  const resolved = await resolveResolvedAniListTvShowFribbFirst(
    entryRouteId,
    options,
  );
  if (!resolved) return null;

  return {
    slug: resolved.routeSlug,
    season: resolved.franchise.entrySeasonNumber,
  };
};

/** Franchise root from bundled Fribb/AniBridge only — no live AniList. */
export const resolveCanonicalAnilistRouteFromFribb = cache(
  async (entryRouteId: string, acceptBareNumeric = true) => {
    const anilistId = resolveAnilistIdForRoute(entryRouteId, {
      acceptBareNumeric,
    });
    if (!anilistId) return null;

    const franchise = await resolveFribbBackedFranchise(anilistId);
    if (!franchise) return null;

    return {
      slug: toAnilistTvRouteSlug(franchise.rootAnilistId),
      season: franchise.entrySeasonNumber,
    };
  },
);
