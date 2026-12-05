import "server-only";

import {
  getCachedAnilistTvMedia,
  mapAniListStatus,
  type AniListTvMedia,
} from "@/lib/anilist-tv-detail";
import { getAniListTitle, type AniListMedia } from "@/lib/anilist-shared";
import { getTmdbIdFromFribb } from "@/lib/fribb-mapping";
import {
  getCachedMovieDetail,
  getCachedTvShowDetail,
} from "@/lib/media-detail-cache";
import type {
  MovieDetailForEnrichment,
  RecentlyWatchedEnrichmentFetchers,
  TvDetailForEnrichment,
} from "@/lib/playback/enrich-recently-watched";
import { shouldPreferAnilistWatchlistMedia } from "@/lib/watchlist/anilist-watchlist-id";
import { resolveTmdbShowToAnilistId } from "@/lib/anime/cross-id-resolver";
import { pickLocalizedCatalogBackdropPath } from "@/lib/catalog-hub-backdrop";
import { loadTmdbImages } from "@/lib/server/enrich-catalog-backdrops";
import { isAnime } from "@/utils/anilist-helpers";
import type { GetImagesResponse } from "@/tmdb/models";

export type TvDetailEnrichmentResult = {
  detail: TvDetailForEnrichment;
  catalog: "anime" | null;
  /** Verified AniList id, when the id space of `contentId`/mapping is known. */
  sourceAnilistId?: number | null;
} | null;

export type TvDetailFetcher = (
  contentId: number,
  seasonNumber?: number | null,
) => Promise<TvDetailEnrichmentResult>;

const startLocalizedBackdrop = (
  id: number,
  mediaType: "movie" | "tv",
): Promise<GetImagesResponse | null> =>
  loadTmdbImages(id, mediaType).catch(() => null);

const applyLocalizedBackdrop = <T extends { backdrop_path?: string | null }>(
  detail: T,
  images: GetImagesResponse | null,
): T => {
  if (!images) {
    return detail;
  }

  const picked = pickLocalizedCatalogBackdropPath({
    backdrop_path: detail.backdrop_path,
    images,
  });
  if (!picked.path || picked.path === detail.backdrop_path) {
    return detail;
  }

  return { ...detail, backdrop_path: picked.path };
};

const readTvDetailName = (
  detail: TvDetailForEnrichment | null | undefined,
): string | null => {
  if (!detail || !("name" in detail) || typeof detail.name !== "string") {
    return null;
  }

  return detail.name;
};

/**
 * Card-only projection of AniList media. The full `getCachedAnilistTvShowDetail`
 * resolves the whole franchise (AniList + TMDB season/episode enrichment) which
 * is unnecessary for a continue-watching card and dominates cold-load latency.
 */
const anilistMediaToTvDetail = (
  media: AniListTvMedia,
): TvDetailForEnrichment => {
  const year = media.startDate?.year ?? media.seasonYear;
  return {
    name: getAniListTitle(media as AniListMedia),
    backdrop_path: media.bannerImage ?? null,
    poster_path:
      media.coverImage?.extraLarge ?? media.coverImage?.large ?? null,
    vote_average:
      typeof media.averageScore === "number"
        ? media.averageScore / 10
        : undefined,
    first_air_date: year ? `${year}-01-01` : undefined,
    genres: (media.genres ?? []).map((name, index) => ({
      id: 16_000 + index,
      name,
    })),
    genre_ids: [16],
    status: mapAniListStatus(media.status),
    sourceAnilistId: media.id,
  };
};

const loadAnilistBackedTvDetail = async (
  contentId: number,
  mappedTmdbId: number | null,
): Promise<TvDetailEnrichmentResult> => {
  const tmdbLookupId = mappedTmdbId ?? contentId;
  const [tmdbDetail, anilistMedia] = await Promise.all([
    getCachedTvShowDetail(String(tmdbLookupId), {
      append: "shell",
    }),
    getCachedAnilistTvMedia(contentId).catch(() => null),
  ]);

  const tmdbName = readTvDetailName(tmdbDetail);

  if (
    anilistMedia &&
    shouldPreferAnilistWatchlistMedia({
      anilistMedia,
      tmdbTitle: tmdbName,
      tmdbFetchSucceeded: Boolean(tmdbName),
      mappedTmdbId,
      contentId,
    })
  ) {
    return { detail: anilistMediaToTvDetail(anilistMedia), catalog: "anime" };
  }

  if (tmdbDetail && tmdbName) {
    return {
      detail: applyLocalizedBackdrop(
        tmdbDetail,
        await startLocalizedBackdrop(tmdbLookupId, "tv"),
      ),
      catalog: null,
    };
  }

  if (anilistMedia) {
    return { detail: anilistMediaToTvDetail(anilistMedia), catalog: "anime" };
  }

  return null;
};

const loadTvDetailForEnrichment = async (
  contentId: number,
  seasonNumber?: number | null,
): Promise<TvDetailEnrichmentResult> => {
  let mappedTmdbId: number | null = null;
  try {
    const mappedRoute = await getTmdbIdFromFribb(contentId);
    mappedTmdbId =
      mappedRoute?.type === "tv" && mappedRoute.id > 0 ? mappedRoute.id : null;
  } catch {
    mappedTmdbId = null;
  }

  if (mappedTmdbId != null && mappedTmdbId !== contentId) {
    // `contentId` resolved as an AniList id via Fribb — carry it so anime
    // hrefs can trust it even when the TMDB detail wins for display.
    const result = await loadAnilistBackedTvDetail(contentId, mappedTmdbId);
    return result ? { ...result, sourceAnilistId: contentId } : null;
  }

  const [tmdbDetail, images] = await Promise.all([
    getCachedTvShowDetail(String(contentId), {
      append: "shell",
    }),
    startLocalizedBackdrop(contentId, "tv"),
  ]);
  const tmdbName = readTvDetailName(tmdbDetail);
  if (tmdbDetail && tmdbName) {
    const localizedDetail = applyLocalizedBackdrop(tmdbDetail, images);
    if (isAnime(localizedDetail)) {
      // Genre-detected anime on a TMDB id: `contentId` is NOT an AniList id.
      // Resolve the real mapping (cached) or leave null — the href then
      // stays on the TMDB experience instead of fabricating /anime/anilist-<tmdbId>.
      let sourceAnilistId: number | null = null;
      try {
        sourceAnilistId = await resolveTmdbShowToAnilistId(
          contentId,
          seasonNumber,
        );
      } catch {
        sourceAnilistId = null;
      }
      return { detail: localizedDetail, catalog: null, sourceAnilistId };
    }

    return { detail: localizedDetail, catalog: null };
  }

  const result = await loadAnilistBackedTvDetail(contentId, mappedTmdbId);
  return result ? { ...result, sourceAnilistId: contentId } : null;
};

export const createTvDetailFetcher = (): TvDetailFetcher => {
  const pending = new Map<string, Promise<TvDetailEnrichmentResult>>();

  return (contentId: number, seasonNumber?: number | null) => {
    const cacheKey = `${contentId}:${seasonNumber ?? ""}`;
    const existing = pending.get(cacheKey);
    if (existing) {
      return existing;
    }

    const promise = loadTvDetailForEnrichment(contentId, seasonNumber);
    pending.set(cacheKey, promise);
    return promise;
  };
};

export const fetchTvDetailForEnrichment = loadTvDetailForEnrichment;

const fetchServerMovieDetail = async (
  contentId: number,
): Promise<MovieDetailForEnrichment | null> => {
  const [detail, images] = await Promise.all([
    getCachedMovieDetail(String(contentId), {
      append: "shell",
    }),
    startLocalizedBackdrop(contentId, "movie"),
  ]);
  if (!detail) {
    return null;
  }

  if ("title" in detail && typeof detail.title === "string") {
    const localized = applyLocalizedBackdrop(detail, images);
    return {
      title: detail.title,
      original_title:
        "original_title" in detail && typeof detail.original_title === "string"
          ? detail.original_title
          : undefined,
      adult: "adult" in detail && detail.adult === true,
      backdrop_path: localized.backdrop_path,
      poster_path: detail.poster_path,
      vote_average: detail.vote_average,
      release_date: detail.release_date,
    };
  }

  return null;
};

export const createServerRecentlyWatchedEnrichmentFetchers = (
  fetchTv: TvDetailFetcher,
): RecentlyWatchedEnrichmentFetchers => ({
  fetchMovie: fetchServerMovieDetail,
  fetchTv: async (stub) => fetchTv(stub.contentId, stub.seasonNumber),
  isAnimeTvDetail: (detail) => isAnime(detail),
});

export const serverRecentlyWatchedEnrichmentFetchers: RecentlyWatchedEnrichmentFetchers =
  createServerRecentlyWatchedEnrichmentFetchers(fetchTvDetailForEnrichment);
