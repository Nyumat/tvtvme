import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { match } from "ts-pattern";

import { fetchSeasonDetailsForCatalog } from "@/components/tvshow/tvshow-api";
import { resolveTvDetailRouteId } from "@/lib/anilist-route-id";
import { queryDetailStaleTime } from "@/lib/cache-policy";
import { queryKeys } from "@/lib/query-keys";
import {
  fetchTvNextEpisode,
  resolveTvContinuation,
  resolveTvPlayTarget,
  type TvContinuation,
} from "@/lib/playback/tv-play-target";
import { resolveTvDetailCatalogFromPathname } from "@/lib/tv-detail-catalog";
import type { LocalTvWatchCoords } from "@/lib/tv-watch-target";

const PLAY_TARGET_STALE_MS = 30_000;

export const tvSeasonRouteQueryOptions = (
  tvRouteId: string,
  seasonNumber: number,
  pagePathname: string,
) =>
  queryOptions({
    queryKey: queryKeys.tvSeasonRoute(tvRouteId, seasonNumber),
    queryFn: async () => {
      const season = await fetchSeasonDetailsForCatalog(
        tvRouteId,
        seasonNumber,
        resolveTvDetailCatalogFromPathname(pagePathname) === "anime"
          ? "anime"
          : null,
      );
      if (!season?.episodes?.length) {
        throw new Error("Could not load episodes for playback resume");
      }
      return season;
    },
    staleTime: queryDetailStaleTime(10 * 60 * 1000),
  });

const continuationKey = (continuation: TvContinuation): string =>
  match(continuation)
    .with(
      { kind: "play" },
      (play) =>
        `play:${play.coords.seasonNumber}:${play.coords.episodeNumber}:${play.resume ? "resume" : "start"}`,
    )
    .with({ kind: "advance" }, (advance) =>
      advance.after
        ? `advance:${advance.after.seasonNumber}:${advance.after.episodeNumber}`
        : "advance:start",
    )
    .exhaustive();

/**
 * One cache entry per (show, saved coords, ledger verdict) so hover
 * preparation, landing hydration, autoplay, and the Play button agree.
 */
export const tvPlayTargetQueryOptions = (
  queryClient: QueryClient,
  {
    contentId,
    pagePathname,
    coords,
  }: {
    contentId: number;
    pagePathname: string;
    coords: LocalTvWatchCoords | null;
  },
) => {
  const tvRouteId = resolveTvDetailRouteId(pagePathname, contentId);
  const continuation = resolveTvContinuation(contentId, coords);
  return queryOptions({
    queryKey: queryKeys.tvPlayTarget(tvRouteId, continuationKey(continuation)),
    queryFn: ({ signal }) =>
      resolveTvPlayTarget(
        continuation,
        {
          loadSeason: async (seasonNumber) =>
            (
              await queryClient.fetchQuery(
                tvSeasonRouteQueryOptions(
                  tvRouteId,
                  seasonNumber,
                  pagePathname,
                ),
              )
            ).episodes,
          loadNextEpisode: (after, nextSignal) =>
            fetchTvNextEpisode(contentId, pagePathname, after, nextSignal),
        },
        signal,
      ),
    staleTime: PLAY_TARGET_STALE_MS,
  });
};
