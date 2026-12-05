"use client";

import { useQuery } from "@tanstack/react-query";
import { usePathname } from "next/navigation";

import { resolveTvDetailRouteId } from "@/lib/anilist-route-id";
import { queryStaleTime } from "@/lib/cache-policy";
import {
  extractVideoRowsFromMediaVideos,
  selectPrimaryTrailerVideo,
  type TrailerPickRow,
} from "@/lib/select-primary-trailer-video";
import {
  resolveTvDetailCatalogFromPathname,
  withTvApiRouteId,
  type TvDetailCatalog,
} from "@/lib/tv-detail-catalog";
import { queryKeys } from "@/lib/query-keys";

function sortTrailerVideos(rows: TrailerPickRow[]): TrailerPickRow[] {
  const primary = selectPrimaryTrailerVideo(rows);
  if (!primary) {
    return rows;
  }

  return [
    primary,
    ...rows.filter((video) => video.key !== primary.key),
  ] as TrailerPickRow[];
}

/**
 * Builds the videos API path with the same id/catalog namespacing as the other
 * detail resources. Without it, an AniList show on `/anime/{id}` was queried
 * against TMDB with the AniList id and returned "resource not found".
 */
export function buildMediaVideosPath(
  mediaType: "tv" | "movie",
  mediaId: number,
  pathname: string,
): string {
  if (mediaType === "movie") {
    return `/api/media/movie/${mediaId}/videos`;
  }

  const catalog = resolveTvDetailCatalogFromPathname(pathname);
  const routeId = resolveTvDetailRouteId(pathname, mediaId);
  return withTvApiRouteId(`/api/media/tv/${routeId}/videos`, catalog);
}

export function resolveMediaVideosCatalog(
  mediaType: "tv" | "movie",
  pathname: string,
): TvDetailCatalog | null {
  return mediaType === "tv"
    ? resolveTvDetailCatalogFromPathname(pathname)
    : null;
}

export function useMediaVideosQuery(
  mediaType: "tv" | "movie",
  mediaId: number,
  initialVideos: TrailerPickRow[],
  enabled: boolean,
) {
  const pathname = usePathname();
  const catalog = resolveMediaVideosCatalog(mediaType, pathname);

  return useQuery({
    queryKey: queryKeys.mediaVideos(mediaType, mediaId, catalog),
    queryFn: async ({ signal }) => {
      const response = await fetch(
        buildMediaVideosPath(mediaType, mediaId, pathname),
        {
          signal,
        },
      );
      if (!response.ok) {
        throw new Error(`Failed to fetch videos: ${response.status}`);
      }

      const data: unknown = await response.json();
      const rows = extractVideoRowsFromMediaVideos(data).filter(
        (video) =>
          (!video.site || video.site === "YouTube") && Boolean(video.key),
      );
      return sortTrailerVideos(rows);
    },
    enabled,
    initialData: initialVideos,
    staleTime: queryStaleTime(30 * 60 * 1000),
  });
}
