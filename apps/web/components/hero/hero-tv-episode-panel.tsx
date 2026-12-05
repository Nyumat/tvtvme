"use client";

import { tvSeasonLabel, tvSeasonSubtitle } from "@/lib/tv-season-label";
import { Button } from "@/components/ui/button";
import { fetchSeasonDetails } from "@/components/tvshow/tvshow-api";
import { useTvDetailCatalog } from "@/hooks/use-tv-detail-catalog";
import {
  fromAnilistTvRouteId,
  parseAnimeAnilistRouteId,
} from "@/lib/anilist-route-id";
import { isAnilistBackedTvRouteId } from "@/lib/tv-detail-catalog";
import {
  episodeListPresentation,
  formatCourSelectLabel,
  findSegmentForEpisode,
  toAnimeDisplayCoords,
  type MappingSegment,
} from "@/lib/anime/tmdb-anilist-map";
import {
  collectEpisodeAnilistIds,
  lookupAnilistEpisodeAsset,
} from "@/lib/anilist-franchise-display";
import { deriveSpecialGroupLabel } from "@/lib/anime/special-seasons";
import { readMappedTmdbTvIdFromMedia } from "@/lib/tv-playback-tmdb-id";
import { normalizeTvContentKey } from "@/lib/tv-watch-target";
import {
  resolveEpisodeThumbnailUrl,
  isPlaceholderEpisodeName,
  shouldPreferKitsuEpisodeTitle,
} from "@/lib/anime/episode-thumbnail-url";
import { resolveEpisodeAnimeSelection } from "@/lib/anime/episode-playback-source";
import { useEpisodeStore } from "@/lib/stores/episode-store";
import {
  episodeToActiveCandidate,
  isActiveEpisode,
  type ActiveTvEpisode,
} from "@/lib/tv-active-episode";
import { useEmbedServerStore } from "@/lib/stores/embed-server-store";
import { stripSearchParam } from "@/lib/navigation/search-params";
import { slugifyHentainiTitle } from "@/lib/scrape/anime/hentaini-slug";
import { useIsHydrated } from "@/hooks/use-is-hydrated";
import { useLocalTvWatchCoords } from "@/hooks/use-local-tv-watch-coords";
import { TvEpisodesPanelSkeleton } from "@/components/tvshow/tv-detail-bootstrap-context";
import { queryDetailStaleTime, queryStaleTime } from "@/lib/cache-policy";
import { fetchTvAllSeasonsClient } from "@/lib/media-detail-tab-client";
import {
  maxLoadedEpisodeNumber,
  shouldPreferSeasonDetails,
} from "@/lib/tv-episode-index";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";
import { Episode, SeasonDetails, TvShowDetails } from "@/lib/domain/typings";
import { useQuery, useQueries, useQueryClient } from "@tanstack/react-query";
import { Tv } from "lucide-react";
import Image from "next/image";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { navigateReplaceWithTransition } from "@/lib/view-transitions/navigate";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { tmdbImage } from "@/tmdb/utils";

export type HeroTvEpisodePanelProps = {
  tvId: string;
  details: TvShowDetails;
  allSeasonDetails?: Record<number, SeasonDetails>;
};

const EPISODE_INITIAL_VISIBLE = 8;
const EPISODE_REVEAL_STEP = 8;
const EPISODE_RANGE_SIZE = 50;
const EPISODE_RANGE_MIN_TOTAL = 20;

type AnimeSeasonMap = {
  segments?: MappingSegment[];
  isAdult?: boolean;
};

type KitsuThumbnailRequest =
  | {
      kind: "tmdb";
      seasonNumber: number;
      sourceAnilistId: number;
      tmdbSeasonCount: number;
    }
  | { kind: "anilist"; anilistId: number };

const seasonHasLoadedEpisodes = (
  seasons: Record<number, SeasonDetails>,
  seasonNumber: number,
): boolean => (seasons[seasonNumber]?.episodes?.length ?? 0) > 0;

type SeasonSummary = {
  seasonNumber: number;
  label: string;
  subtitle: string | null;
  episodeCount: number;
  posterPath: string | null;
  year: string | null;
  overview: string | null;
};

const formatSeasonYear = (airDate: string | null | undefined) => {
  if (!airDate) return null;
  const parsed = new Date(`${airDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  return String(parsed.getUTCFullYear());
};

const buildSeasonSummaries = (
  seasonNumbers: number[],
  seasons: TvShowDetails["seasons"],
  loadedSeasonDetails: Record<number, SeasonDetails>,
  fallbackPosterPath: string | null | undefined,
  showTitle: string,
  useTmdbLabels: boolean,
): SeasonSummary[] =>
  seasonNumbers.map((seasonNumber) => {
    const meta = (seasons ?? []).find(
      (season) => season.season_number === seasonNumber,
    );
    const loadedCount = loadedSeasonDetails[seasonNumber]?.episodes.length ?? 0;
    return {
      seasonNumber,
      label: useTmdbLabels
        ? tvSeasonLabel(seasonNumber)
        : meta?.name?.trim() || `Season ${seasonNumber}`,
      subtitle: useTmdbLabels
        ? tvSeasonSubtitle(seasonNumber, meta?.name, showTitle)
        : null,
      episodeCount: Math.max(loadedCount, meta?.episode_count ?? 0),
      posterPath: meta?.poster_path ?? fallbackPosterPath ?? null,
      year: formatSeasonYear(
        loadedSeasonDetails[seasonNumber]?.episodes[0]?.air_date ||
          meta?.air_date,
      ),
      overview: meta?.overview?.trim() || null,
    };
  });

const episodeDisplayTitle = (name: string, episodeNumber: number): string => {
  const trimmed = name.trim();
  if (!trimmed || isPlaceholderEpisodeName(trimmed)) {
    return `Episode ${episodeNumber}`;
  }
  return trimmed;
};

type KitsuEpisodeAssets = {
  thumbnails: Record<number, string>;
  titles: Record<number, string>;
};

const fetchKitsuEpisodeAssets = async (
  tvId: string,
  request: KitsuThumbnailRequest,
): Promise<KitsuEpisodeAssets> => {
  const params = new URLSearchParams(
    request.kind === "anilist"
      ? { anilistId: String(request.anilistId) }
      : {
          tmdbShowId: tvId,
          seasonNumber: String(request.seasonNumber),
          sourceAnilistId: String(request.sourceAnilistId),
          tmdbSeasonCount: String(request.tmdbSeasonCount),
        },
  );

  const response = await fetch(`/api/anime/episode-thumbnails?${params}`);
  if (!response.ok) {
    return { thumbnails: {}, titles: {} };
  }

  const payload = (await response.json()) as {
    thumbnails?: Record<string, string>;
    titles?: Record<string, string>;
  };
  const thumbnails: Record<number, string> = {};
  const titles: Record<number, string> = {};

  for (const [key, value] of Object.entries(payload.thumbnails ?? {})) {
    const episodeNumber = Number(key);
    if (Number.isInteger(episodeNumber) && episodeNumber > 0 && value) {
      thumbnails[episodeNumber] = value;
    }
  }

  for (const [key, value] of Object.entries(payload.titles ?? {})) {
    const episodeNumber = Number(key);
    if (Number.isInteger(episodeNumber) && episodeNumber > 0 && value) {
      titles[episodeNumber] = value;
    }
  }

  return { thumbnails, titles };
};

type StandardEpisodeCardProps = {
  imageUrl: string | null;
  episodeNumber: number;
  title: string;
  overview?: string | null;
  runtime?: number | null;
  onPlay: () => void;
  isActive?: boolean;
  activeRef?: (node: HTMLButtonElement | null) => void;
};

function StandardEpisodeCard({
  imageUrl,
  episodeNumber,
  title,
  overview,
  runtime,
  onPlay,
  isActive = false,
  activeRef,
}: StandardEpisodeCardProps) {
  return (
    <button
      type="button"
      onClick={onPlay}
      ref={isActive ? activeRef : undefined}
      aria-label={`Play ${title}`}
      aria-current={isActive ? "true" : undefined}
      className={cn(
        "group flex w-full items-start gap-4 rounded-xl text-left focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:gap-6",
        isActive && "ring-2 ring-primary ring-offset-2 ring-offset-background",
      )}
    >
      <span className="relative aspect-video w-40 shrink-0 overflow-hidden rounded-lg bg-muted sm:w-56 lg:w-60">
        {imageUrl ? (
          <Image
            src={imageUrl}
            alt=""
            width={640}
            height={360}
            className="h-full w-full object-cover transition duration-300 group-hover:brightness-110"
          />
        ) : (
          <span className="flex h-full w-full items-center justify-center">
            <Tv className="size-5 text-muted-foreground" aria-hidden />
          </span>
        )}
        {isActive ? (
          <span className="absolute left-2 top-2 rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-primary-foreground">
            Now playing
          </span>
        ) : null}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1.5 py-0.5">
        <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
          Episode {episodeNumber}
          {runtime ? ` \u00b7 ${runtime} min` : ""}
        </span>
        <span
          className={cn(
            "text-base font-semibold leading-snug transition-colors group-hover:text-primary sm:text-lg",
            isActive ? "text-primary" : "text-foreground",
          )}
        >
          {title}
        </span>
        {overview ? (
          <span className="line-clamp-3 text-sm leading-relaxed text-muted-foreground">
            {overview}
          </span>
        ) : null}
      </span>
    </button>
  );
}

function EpisodeGridSkeleton(_props: { count: number }) {
  return null;
}

export function HeroTvEpisodePanel({
  tvId,
  details,
  allSeasonDetails,
}: HeroTvEpisodePanelProps) {
  const isHydrated = useIsHydrated();
  const queryClient = useQueryClient();
  const catalog = useTvDetailCatalog();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const consumedSeasonParamRef = useRef(false);
  const isAnilistRoute = isAnilistBackedTvRouteId(tvId, catalog);
  const routeAnilistId = isAnilistRoute
    ? (parseAnimeAnilistRouteId(tvId) ?? fromAnilistTvRouteId(tvId))
    : null;
  const mappedTmdbTvId = readMappedTmdbTvIdFromMedia(details);
  const seasonNumbers = useMemo(() => {
    const fromDetails = (details.seasons ?? [])
      .filter((season) => season.season_number >= 0)
      .map((season) => season.season_number)
      .sort((left, right) =>
        left === 0 ? 1 : right === 0 ? -1 : left - right,
      );

    return fromDetails.length > 0 ? fromDetails : [1];
  }, [details.seasons]);

  const {
    selectedEpisode,
    seasonNumber: storeSeason,
    tvShowId,
    defaultAnilistId,
    defaultIsAdultAnime,
    setSelectedEpisode,
    setDefaultAnilistId,
  } = useEpisodeStore();
  const requestedSeason = Number.parseInt(searchParams.get("season") ?? "", 10);
  const localCoords = useLocalTvWatchCoords(details.id);

  const storeMatchesRoute = useMemo(
    () => normalizeTvContentKey(tvShowId ?? "") === normalizeTvContentKey(tvId),
    [tvId, tvShowId],
  );

  // The episode the player is currently on, for highlighting in the list.
  const activeEpisode = useMemo<ActiveTvEpisode | null>(
    () =>
      storeMatchesRoute && selectedEpisode
        ? { episode: selectedEpisode, seasonNumber: storeSeason }
        : null,
    [storeMatchesRoute, selectedEpisode, storeSeason],
  );

  // Browsing the season list must not touch playback state; only an episode
  // click updates the store. `browsedSeason` keeps the list view independent.
  const [browsedSeason, setBrowsedSeason] = useState<number | null>(null);

  const selectedSeason = useMemo(() => {
    if (browsedSeason != null && seasonNumbers.includes(browsedSeason)) {
      return browsedSeason;
    }

    if (
      storeMatchesRoute &&
      storeSeason &&
      seasonNumbers.includes(storeSeason)
    ) {
      return storeSeason;
    }

    if (
      Number.isInteger(requestedSeason) &&
      requestedSeason > 0 &&
      seasonNumbers.includes(requestedSeason)
    ) {
      return requestedSeason;
    }

    if (localCoords && seasonNumbers.includes(localCoords.seasonNumber)) {
      return localCoords.seasonNumber;
    }

    return seasonNumbers.find((season) => season > 0) ?? seasonNumbers[0] ?? 1;
  }, [
    browsedSeason,
    localCoords,
    requestedSeason,
    seasonNumbers,
    storeMatchesRoute,
    storeSeason,
  ]);

  // Follow playback when it targets another season (episode click, resume),
  // but never lead it from a season-tab browse.
  useEffect(() => {
    if (
      storeMatchesRoute &&
      storeSeason &&
      seasonNumbers.includes(storeSeason)
    ) {
      setBrowsedSeason(storeSeason);
    }
  }, [activeEpisode, seasonNumbers, storeMatchesRoute, storeSeason]);

  const [loadedSeasonDetails, setLoadedSeasonDetails] = useState<
    Record<number, SeasonDetails>
  >(() => allSeasonDetails ?? {});

  useEffect(() => {
    if (!allSeasonDetails) return;
    setLoadedSeasonDetails((current) => {
      const merged: Record<number, SeasonDetails> = {
        ...allSeasonDetails,
        ...current,
      };
      for (const [key, season] of Object.entries(allSeasonDetails)) {
        const seasonNumber = Number(key);
        if (!Number.isInteger(seasonNumber) || seasonNumber <= 0) continue;
        const existing = merged[seasonNumber];
        if (shouldPreferSeasonDetails(existing, season)) {
          merged[seasonNumber] = season;
        }
      }
      return merged;
    });
  }, [allSeasonDetails]);

  useEffect(() => {
    if (!isHydrated || consumedSeasonParamRef.current) {
      return;
    }

    consumedSeasonParamRef.current = true;

    if (
      Number.isInteger(requestedSeason) &&
      requestedSeason > 0 &&
      seasonNumbers.includes(requestedSeason)
    ) {
      setBrowsedSeason(requestedSeason);
    }
  }, [isHydrated, requestedSeason, seasonNumbers]);

  useEffect(() => {
    if (!isAnilistRoute || routeAnilistId === null) return;

    setDefaultAnilistId(routeAnilistId, details.adult === true);
    useEmbedServerStore
      .getState()
      .setAnimeTitleSlug(
        slugifyHentainiTitle(details.original_name ?? details.name),
      );
  }, [
    details.adult,
    details.name,
    details.original_name,
    isAnilistRoute,
    routeAnilistId,
    setDefaultAnilistId,
  ]);

  const selectedSeasonHasEpisodes = seasonHasLoadedEpisodes(
    loadedSeasonDetails,
    selectedSeason,
  );

  const animeMapTmdbShowId =
    typeof mappedTmdbTvId === "number" && mappedTmdbTvId > 0
      ? mappedTmdbTvId
      : isAnilistRoute
        ? null
        : Number(tvId);
  const mapTmdbSeason = useMemo(() => {
    if (!isAnilistRoute) return selectedSeason;
    const episodes = loadedSeasonDetails[selectedSeason]?.episodes ?? [];
    const selectedSource = selectedEpisode?.sourceTmdbSeasonNumber;
    if (
      selectedSource != null &&
      episodes.some((episode) => episode.id === selectedEpisode?.id)
    ) {
      return selectedSource;
    }
    const unique = [
      ...new Set(
        episodes.flatMap((episode) =>
          typeof episode.sourceTmdbSeasonNumber === "number"
            ? [episode.sourceTmdbSeasonNumber]
            : [],
        ),
      ),
    ];
    return unique.length === 1 ? unique[0]! : (unique[0] ?? selectedSeason);
  }, [isAnilistRoute, loadedSeasonDetails, selectedEpisode, selectedSeason]);
  const anilistSegmentsInDisplaySeason = useMemo(() => {
    const episodes = loadedSeasonDetails[selectedSeason]?.episodes ?? [];
    const ids = new Set<number>();
    for (const episode of episodes) {
      if (typeof episode.sourceAnilistId !== "number") continue;
      if (episode.isSpecial) continue;
      ids.add(episode.sourceAnilistId);
    }
    return ids.size;
  }, [loadedSeasonDetails, selectedSeason]);
  const canMapAnimeSeason =
    Number.isInteger(defaultAnilistId) &&
    typeof animeMapTmdbShowId === "number" &&
    Number.isInteger(animeMapTmdbShowId) &&
    animeMapTmdbShowId > 0 &&
    mapTmdbSeason > 0;

  const animeSeasonMapQuery = useQuery({
    queryKey: queryKeys.animeSeasonMap(
      animeMapTmdbShowId ?? 0,
      mapTmdbSeason,
      defaultAnilistId ?? 0,
    ),
    queryFn: async (): Promise<AnimeSeasonMap> => {
      const response = await fetch(
        `/api/map?tmdbShowId=${encodeURIComponent(String(animeMapTmdbShowId))}&tmdbSeason=${mapTmdbSeason}&sourceAnilistId=${defaultAnilistId}`,
      );
      if (!response.ok) {
        throw new Error("anime season map failed");
      }
      return response.json() as Promise<AnimeSeasonMap>;
    },
    enabled: isHydrated && canMapAnimeSeason,
    staleTime: queryDetailStaleTime(60 * 60 * 1000),
    refetchOnMount: false,
  });

  const animeSegments = animeSeasonMapQuery.data?.segments ?? [];
  const requiredMaxEpisode = useMemo(() => {
    if (isAnilistRoute) {
      return (
        details.seasons?.find(
          (season) => season.season_number === selectedSeason,
        )?.episode_count ?? 0
      );
    }
    return animeSegments.length > 0
      ? Math.max(...animeSegments.map((segment) => segment.endEpisode))
      : 0;
  }, [animeSegments, details.seasons, isAnilistRoute, selectedSeason]);
  // Keep one canonical season key shared with the server hydration and
  // `useTvEpisodeHydrate`. The anime season endpoint returns the same payload
  // the server already hydrated, so a `[..., requiredMaxEpisode]` suffix only
  // created a second cache entry that forced a duplicate fetch.
  const seasonQueryKey = queryKeys.tvSeasonRoute(tvId, selectedSeason);
  const loadedMaxEpisode = useMemo(
    () => maxLoadedEpisodeNumber(loadedSeasonDetails[selectedSeason]?.episodes),
    [loadedSeasonDetails, selectedSeason],
  );
  const seasonEpisodeListIncomplete =
    requiredMaxEpisode > 0 &&
    animeSeasonMapQuery.isSuccess &&
    (loadedMaxEpisode === 0 || loadedMaxEpisode < requiredMaxEpisode);

  const selectedSeasonQuery = useQuery({
    queryKey: seasonQueryKey,
    queryFn: async () => {
      const seasonDetail = await fetchSeasonDetails(tvId, selectedSeason);
      if (!seasonDetail) {
        throw new Error(`Could not load season ${selectedSeason}`);
      }
      return seasonDetail;
    },
    enabled:
      isHydrated &&
      seasonNumbers.includes(selectedSeason) &&
      (!selectedSeasonHasEpisodes || seasonEpisodeListIncomplete),
    staleTime: queryDetailStaleTime(60 * 60 * 1000),
    refetchOnMount: false,
    retry: 2,
  });

  const listPresentation = episodeListPresentation({
    isAnilistRoute,
    anilistFranchiseSeasonCount: seasonNumbers.length,
    anilistSegmentsInDisplaySeason,
    tmdbSeasonCount: seasonNumbers.length,
    segmentCount: animeSegments.length,
  });
  const { splitCour } = listPresentation;

  useEffect(() => {
    const seasonDetail = selectedSeasonQuery.data;
    if (!seasonDetail) return;
    setLoadedSeasonDetails((current) => {
      const existing = current[seasonDetail.season_number];
      if (!shouldPreferSeasonDetails(existing, seasonDetail)) {
        return current;
      }
      return {
        ...current,
        [seasonDetail.season_number]: seasonDetail,
      };
    });
  }, [selectedSeasonQuery.data]);

  const seasonEpisodes = useMemo(
    () => loadedSeasonDetails[selectedSeason]?.episodes ?? [],
    [loadedSeasonDetails, selectedSeason],
  );

  const isAnimeTmdbPage = !isAnilistRoute && Number.isInteger(defaultAnilistId);
  const tmdbSeasonCount = seasonNumbers.length;

  const allSeasonsForSearchQuery = useQuery({
    queryKey: queryKeys.tvAllSeasons(tvId),
    queryFn: () => fetchTvAllSeasonsClient(tvId, catalog),
    enabled: isHydrated && (isAnilistRoute || isAnimeTmdbPage),
    staleTime: queryStaleTime(60 * 60 * 1000),
  });

  useEffect(() => {
    const searchedSeasons = allSeasonsForSearchQuery.data;
    if (!searchedSeasons) return;
    setLoadedSeasonDetails((current) => {
      const merged: Record<number, SeasonDetails> = { ...current };
      for (const [key, season] of Object.entries(searchedSeasons)) {
        const seasonNumber = Number(key);
        if (!Number.isInteger(seasonNumber) || seasonNumber <= 0) continue;
        const existing = merged[seasonNumber];
        if (shouldPreferSeasonDetails(existing, season)) {
          merged[seasonNumber] = season;
        }
      }
      return merged;
    });
  }, [allSeasonsForSearchQuery.data]);

  useEffect(() => {
    if (!isHydrated || !selectedSeasonHasEpisodes) {
      return;
    }

    const unloadedSeasons = seasonNumbers.filter(
      (seasonNumber) =>
        !seasonHasLoadedEpisodes(loadedSeasonDetails, seasonNumber),
    );
    if (unloadedSeasons.length === 0) {
      return;
    }

    const selectedIndex = seasonNumbers.indexOf(selectedSeason);
    const prefetchOrder = [
      seasonNumbers[selectedIndex + 1],
      seasonNumbers[selectedIndex - 1],
      ...unloadedSeasons,
    ].filter(
      (seasonNumber): seasonNumber is number =>
        Number.isInteger(seasonNumber) &&
        seasonNumber > 0 &&
        seasonNumber !== selectedSeason &&
        !seasonHasLoadedEpisodes(loadedSeasonDetails, seasonNumber),
    );

    const nextSeason = prefetchOrder[0];
    if (!nextSeason) {
      return;
    }

    void queryClient.prefetchQuery({
      queryKey: queryKeys.tvSeasonRoute(tvId, nextSeason),
      queryFn: () => fetchSeasonDetails(tvId, nextSeason),
      staleTime: queryDetailStaleTime(60 * 60 * 1000),
    });
  }, [
    isHydrated,
    loadedSeasonDetails,
    queryClient,
    seasonNumbers,
    selectedSeason,
    selectedSeasonHasEpisodes,
    tvId,
  ]);

  const kitsuThumbnailRequests = useMemo((): KitsuThumbnailRequest[] => {
    if (isAnilistRoute) {
      return collectEpisodeAnilistIds(
        Object.values(loadedSeasonDetails).flatMap((season) => season.episodes),
      ).map((anilistId) => ({ kind: "anilist" as const, anilistId }));
    }
    if (splitCour) {
      return animeSegments.map((segment) => ({
        kind: "anilist" as const,
        anilistId: segment.anilistMediaId,
      }));
    }

    if (
      !isAnimeTmdbPage ||
      defaultAnilistId === null ||
      !Number.isInteger(defaultAnilistId)
    ) {
      return [];
    }

    const sourceAnilistId = defaultAnilistId;

    const seasonNumbersToFetch = new Set<number>([selectedSeason]);

    return [...seasonNumbersToFetch].map((seasonNumber) => ({
      kind: "tmdb" as const,
      seasonNumber,
      sourceAnilistId,
      tmdbSeasonCount,
    }));
  }, [
    animeSegments,
    defaultAnilistId,
    isAnimeTmdbPage,
    selectedSeason,
    tmdbSeasonCount,
    splitCour,
    isAnilistRoute,
    loadedSeasonDetails,
  ]);

  const kitsuThumbnailsEnabled =
    isHydrated && (isAnimeTmdbPage || isAnilistRoute);

  const kitsuThumbnailQueries = useQueries({
    queries: kitsuThumbnailRequests.map((request) => ({
      queryKey:
        request.kind === "anilist"
          ? ["kitsu-episode-thumbnails", "anilist", request.anilistId]
          : [
              "kitsu-episode-thumbnails",
              "tmdb",
              tvId,
              request.seasonNumber,
              request.sourceAnilistId,
              request.tmdbSeasonCount,
            ],
      queryFn: () => fetchKitsuEpisodeAssets(tvId, request),
      enabled: kitsuThumbnailsEnabled,
      staleTime: queryStaleTime(24 * 60 * 60 * 1000),
    })),
  });

  const kitsuThumbnailsBySeason = useMemo(() => {
    const map: Record<number, Record<number, string>> = {};
    for (const [index, request] of kitsuThumbnailRequests.entries()) {
      if (request.kind !== "tmdb") continue;
      const data = kitsuThumbnailQueries[index]?.data?.thumbnails;
      if (data) {
        map[request.seasonNumber] = data;
      }
    }
    return map;
  }, [kitsuThumbnailQueries, kitsuThumbnailRequests]);

  const kitsuThumbnailsByAnilist = useMemo(() => {
    const map: Record<number, Record<number, string>> = {};
    for (const [index, request] of kitsuThumbnailRequests.entries()) {
      if (request.kind !== "anilist") continue;
      const data = kitsuThumbnailQueries[index]?.data?.thumbnails;
      if (data) {
        map[request.anilistId] = data;
      }
    }
    return map;
  }, [kitsuThumbnailQueries, kitsuThumbnailRequests]);

  const kitsuTitlesBySeason = useMemo(() => {
    const map: Record<number, Record<number, string>> = {};
    for (const [index, request] of kitsuThumbnailRequests.entries()) {
      if (request.kind !== "tmdb") continue;
      const data = kitsuThumbnailQueries[index]?.data?.titles;
      if (data) {
        map[request.seasonNumber] = data;
      }
    }
    return map;
  }, [kitsuThumbnailQueries, kitsuThumbnailRequests]);

  const kitsuTitlesByAnilist = useMemo(() => {
    const map: Record<number, Record<number, string>> = {};
    for (const [index, request] of kitsuThumbnailRequests.entries()) {
      if (request.kind !== "anilist") continue;
      const data = kitsuThumbnailQueries[index]?.data?.titles;
      if (data) {
        map[request.anilistId] = data;
      }
    }
    return map;
  }, [kitsuThumbnailQueries, kitsuThumbnailRequests]);

  const lookupKitsuAsset = useCallback(
    (
      byAnilist: Record<number, Record<number, string>>,
      bySeason: Record<number, Record<number, string>>,
      episode: Episode,
      seasonNumber: number,
    ) => {
      if (isAnilistRoute) return lookupAnilistEpisodeAsset(byAnilist, episode);
      if (splitCour && seasonNumber === selectedSeason) {
        const segment = findSegmentForEpisode(
          animeSegments,
          episode.episode_number,
        );
        if (!segment) return null;
        const relativeEpisode =
          episode.episode_number - segment.startEpisode + 1;
        return byAnilist[segment.anilistMediaId]?.[relativeEpisode] ?? null;
      }

      return bySeason[seasonNumber]?.[episode.episode_number] ?? null;
    },
    [animeSegments, isAnilistRoute, selectedSeason, splitCour],
  );

  const resolveKitsuThumbnail = useCallback(
    (episode: Episode, seasonNumber: number) =>
      lookupKitsuAsset(
        kitsuThumbnailsByAnilist,
        kitsuThumbnailsBySeason,
        episode,
        seasonNumber,
      ),
    [kitsuThumbnailsByAnilist, kitsuThumbnailsBySeason, lookupKitsuAsset],
  );

  const resolveKitsuTitle = useCallback(
    (episode: Episode, seasonNumber: number) =>
      lookupKitsuAsset(
        kitsuTitlesByAnilist,
        kitsuTitlesBySeason,
        episode,
        seasonNumber,
      ),
    [kitsuTitlesByAnilist, kitsuTitlesBySeason, lookupKitsuAsset],
  );

  const handleEpisodeClick = useCallback(
    (episode: Episode, episodeSeason: number, options?: { play?: boolean }) => {
      const seasonEpisodes =
        loadedSeasonDetails[episodeSeason]?.episodes ??
        allSeasonDetails?.[episodeSeason]?.episodes;

      const playbackTmdbEpisode =
        episode.sourceTmdbEpisodeNumber ?? episode.episode_number;
      const playbackTmdbSeason =
        episode.sourceTmdbSeasonNumber ?? episodeSeason;
      const segment =
        episodeSeason === selectedSeason && playbackTmdbSeason === mapTmdbSeason
          ? findSegmentForEpisode(animeSegments, playbackTmdbEpisode)
          : null;
      const animeDisplay = segment
        ? toAnimeDisplayCoords(animeSegments, playbackTmdbEpisode)
        : null;
      const anilistRouteId = routeAnilistId;
      const embeddedSelection = resolveEpisodeAnimeSelection(episode, {
        animeSeasonNumber: anilistRouteId ? episodeSeason : null,
        isAdult:
          animeSeasonMapQuery.data?.isAdult === true ||
          defaultIsAdultAnime ||
          details.adult === true,
      });
      const animeInfo = embeddedSelection
        ? embeddedSelection.animeInfo
        : segment
          ? {
              anilistId: segment.anilistMediaId,
              startEpisode: segment.startEpisode,
              endEpisode: segment.endEpisode,
            }
          : undefined;
      const animeSeasonNumber = embeddedSelection
        ? (embeddedSelection.mapping.animeSeasonNumber ??
          (anilistRouteId ? episodeSeason : null))
        : animeDisplay
          ? animeDisplay.seasonNumber
          : anilistRouteId
            ? episodeSeason
            : null;

      const mapIsAdult = animeSeasonMapQuery.data?.isAdult === true;
      const shouldPlay = options?.play === true;
      setSelectedEpisode(
        episode,
        tvId,
        episodeSeason,
        animeInfo,
        !shouldPlay,
        seasonEpisodes,
        embeddedSelection
          ? embeddedSelection.mapping
          : segment
            ? {
                confidence: "high" as const,
                isAdult:
                  mapIsAdult || defaultIsAdultAnime || details.adult === true,
                animeSeasonNumber,
                relativeEpisodeNumber: animeDisplay?.episodeNumber,
              }
            : anilistRouteId
              ? {
                  confidence: "low" as const,
                  isAdult:
                    mapIsAdult || defaultIsAdultAnime || details.adult === true,
                  animeSeasonNumber,
                }
              : undefined,
        shouldPlay,
      );
    },
    [
      allSeasonDetails,
      animeSeasonMapQuery.data?.isAdult,
      animeSegments,
      defaultIsAdultAnime,
      details.adult,
      loadedSeasonDetails,
      mapTmdbSeason,
      routeAnilistId,
      selectedSeason,
      setSelectedEpisode,
      tvId,
    ],
  );

  const hasBootstrappedEpisodes = seasonNumbers.some((seasonNumber) =>
    seasonHasLoadedEpisodes(loadedSeasonDetails, seasonNumber),
  );

  const showSeasonEpisodeSkeleton =
    selectedSeasonQuery.isLoading ||
    (selectedSeasonQuery.isFetching && !selectedSeasonHasEpisodes) ||
    (seasonEpisodeListIncomplete && selectedSeasonQuery.isFetching);

  const seasonSummaries = useMemo(
    () =>
      buildSeasonSummaries(
        seasonNumbers,
        details.seasons,
        loadedSeasonDetails,
        details.poster_path,
        details.name,
        catalog === "tvshows",
      ),
    [
      details.poster_path,
      details.seasons,
      details.name,
      catalog,
      loadedSeasonDetails,
      seasonNumbers,
    ],
  );

  const selectedSeasonSummary = seasonSummaries.find(
    (season) => season.seasonNumber === selectedSeason,
  );
  const allSortedSeasonEpisodes = useMemo(
    () =>
      [...seasonEpisodes].sort((a, b) => a.episode_number - b.episode_number),
    [seasonEpisodes],
  );
  const parts = useMemo(() => {
    if (!isAnilistRoute || selectedSeason === 0) return [];
    const groups = new Map<string, Episode[]>();
    for (const episode of allSortedSeasonEpisodes) {
      const key = episode.isSpecial
        ? "finale"
        : String(episode.sourceAnilistId ?? "unknown");
      const group = groups.get(key) ?? [];
      group.push(episode);
      groups.set(key, group);
    }
    return groups.size > 1
      ? [...groups.entries()].map(([key, episodes], index) => ({
          key,
          episodes,
          label:
            key === "finale"
              ? (deriveSpecialGroupLabel(
                  [episodes.map((episode) => episode.name)],
                  [details.name],
                ) ?? "Specials")
              : formatCourSelectLabel(
                  {
                    anilistMediaId: episodes[0]?.sourceAnilistId ?? 0,
                    startEpisode: 1,
                    endEpisode: episodes.length,
                  },
                  index,
                  { besideTmdbSeasons: true },
                ),
        }))
      : [];
  }, [allSortedSeasonEpisodes, details.name, isAnilistRoute, selectedSeason]);
  const [selectedPart, setSelectedPart] = useState<{
    season: number;
    key: string;
  } | null>(null);
  const activePart =
    parts.find(
      (part) =>
        selectedPart !== null &&
        selectedPart.season === selectedSeason &&
        part.key === selectedPart.key,
    ) ?? parts[0];
  const sortedSeasonEpisodes = activePart?.episodes ?? allSortedSeasonEpisodes;
  const entryMetadata = (
    loadedSeasonDetails[selectedSeason] as
      | (SeasonDetails & {
          entryMetadata?: Record<
            number,
            { overview: string; air_date: string | null }
          >;
        })
      | undefined
  )?.entryMetadata;
  const partMetadata =
    activePart?.episodes[0]?.sourceAnilistId != null
      ? entryMetadata?.[activePart.episodes[0].sourceAnilistId]
      : undefined;
  const seasonOverview = activePart
    ? partMetadata?.overview || null
    : (selectedSeasonSummary?.overview ?? null);

  const isAnime = isAnilistRoute || isAnimeTmdbPage;
  const useEpisodeRanges =
    isAnime &&
    seasonNumbers.length === 1 &&
    sortedSeasonEpisodes.length > EPISODE_RANGE_MIN_TOTAL;

  const episodeRanges = useMemo(() => {
    if (!useEpisodeRanges) return [];
    const ranges: { key: string; start: number; end: number }[] = [];
    for (
      let index = 0;
      index < sortedSeasonEpisodes.length;
      index += EPISODE_RANGE_SIZE
    ) {
      const slice = sortedSeasonEpisodes.slice(
        index,
        index + EPISODE_RANGE_SIZE,
      );
      const start = slice[0]?.episode_number ?? index + 1;
      const end = slice[slice.length - 1]?.episode_number ?? start;
      ranges.push({ key: `${start}-${end}`, start, end });
    }
    return ranges;
  }, [sortedSeasonEpisodes, useEpisodeRanges]);

  const [activeRangeKey, setActiveRangeKey] = useState<string | null>(null);

  const activeRange =
    episodeRanges.find((range) => range.key === activeRangeKey) ??
    episodeRanges[0] ??
    null;

  const rangeEpisodes = activeRange
    ? sortedSeasonEpisodes.filter(
        (episode) =>
          episode.episode_number >= activeRange.start &&
          episode.episode_number <= activeRange.end,
      )
    : sortedSeasonEpisodes;

  const revealKey = `season:${selectedSeason}:part:${activePart?.key ?? "all"}:range:${activeRange?.key ?? "all"}`;
  const [visibleEpisodeCount, setVisibleEpisodeCount] = useState(
    EPISODE_INITIAL_VISIBLE,
  );
  // Reserve the tallest initial episode page seen so far so switching seasons
  // can't collapse the panel and shift the layout below.
  const episodeGridRef = useRef<HTMLDivElement | null>(null);
  const [episodeGridMinHeight, setEpisodeGridMinHeight] = useState<
    number | undefined
  >(undefined);

  const activeCardRef = useRef<HTMLButtonElement | null>(null);
  const pendingActiveScrollRef = useRef(false);
  const setActiveCardRef = useCallback((node: HTMLButtonElement | null) => {
    activeCardRef.current = node;
  }, []);

  const matchActiveEpisode = useCallback(
    (episode: Episode, seasonNumber: number) =>
      isActiveEpisode(
        episodeToActiveCandidate(episode, seasonNumber),
        activeEpisode,
      ),
    [activeEpisode],
  );

  useEffect(() => {
    setActiveRangeKey(null);
  }, [selectedSeason]);

  // Keep the player's episode visible: jump to its range/page, then scroll it
  // into view. Runs when playback moves to a new episode or season.
  useEffect(() => {
    if (!activeEpisode) {
      return;
    }

    const index = sortedSeasonEpisodes.findIndex((episode) =>
      matchActiveEpisode(episode, selectedSeason),
    );
    if (index < 0) {
      return;
    }

    const activeSeasonEpisode = sortedSeasonEpisodes[index]!;

    if (useEpisodeRanges) {
      const targetRange = episodeRanges.find(
        (range) =>
          activeSeasonEpisode.episode_number >= range.start &&
          activeSeasonEpisode.episode_number <= range.end,
      );
      if (targetRange && targetRange.key !== activeRange?.key) {
        setActiveRangeKey(targetRange.key);
      }
    }

    setVisibleEpisodeCount((current) => Math.max(current, index + 1));
    pendingActiveScrollRef.current = true;
  }, [
    activeEpisode,
    matchActiveEpisode,
    selectedSeason,
    sortedSeasonEpisodes,
    useEpisodeRanges,
    episodeRanges,
  ]);

  // Reset the page when the visible range changes, but never hide the episode
  // the player is on.
  useEffect(() => {
    setVisibleEpisodeCount((current) => {
      if (!activeEpisode) {
        return EPISODE_INITIAL_VISIBLE;
      }
      const index = rangeEpisodes.findIndex((episode) =>
        matchActiveEpisode(episode, selectedSeason),
      );
      return index >= 0
        ? Math.max(current, index + 1, EPISODE_INITIAL_VISIBLE)
        : EPISODE_INITIAL_VISIBLE;
    });
    // Intentionally keyed on the range/season so manual pagination is preserved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealKey]);

  // Scroll to the active card once it is mounted, but only when the browser
  // section is on screen so playback elsewhere on the page can't yank the view.
  useEffect(() => {
    if (!pendingActiveScrollRef.current) {
      return;
    }
    const node = activeCardRef.current;
    if (!node) {
      return;
    }
    pendingActiveScrollRef.current = false;
    const section = node.closest("[data-episode-browser]");
    const sectionRect = section?.getBoundingClientRect();
    const sectionInView = sectionRect
      ? sectionRect.top < window.innerHeight && sectionRect.bottom > 0
      : false;
    if (!sectionInView) {
      return;
    }
    node.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [revealKey, visibleEpisodeCount, activeEpisode]);

  const totalEpisodeCount = rangeEpisodes.length;

  useLayoutEffect(() => {
    if (visibleEpisodeCount !== EPISODE_INITIAL_VISIBLE) {
      return;
    }
    const node = episodeGridRef.current;
    if (!node) return;
    const measured = node.offsetHeight;
    if (measured <= 0) return;
    setEpisodeGridMinHeight((current) =>
      current == null ? measured : Math.max(current, measured),
    );
  }, [revealKey, totalEpisodeCount, visibleEpisodeCount]);

  const hasMoreEpisodes = visibleEpisodeCount < totalEpisodeCount;
  const revealMore = useCallback(() => {
    setVisibleEpisodeCount((current) =>
      Math.min(current + EPISODE_REVEAL_STEP, totalEpisodeCount),
    );
  }, [totalEpisodeCount]);

  const handleSeasonSelect = useCallback(
    (seasonNumber: number) => {
      if (seasonNumber === selectedSeason) return;
      setBrowsedSeason(seasonNumber);
      if (searchParams.has("season")) {
        navigateReplaceWithTransition(
          router,
          stripSearchParam(pathname, searchParams, "season"),
          { scroll: false, skipTransition: true },
        );
      }
    },
    [pathname, router, searchParams, selectedSeason],
  );

  if (seasonNumbers.length === 0) {
    return null;
  }

  if (!isHydrated && !hasBootstrappedEpisodes) {
    return <TvEpisodesPanelSkeleton />;
  }

  const episodeCount = sortedSeasonEpisodes.length;
  const seasonMeta = [
    activePart
      ? formatSeasonYear(partMetadata?.air_date)
      : selectedSeasonSummary?.year,
    `${episodeCount} episode${episodeCount === 1 ? "" : "s"}`,
  ].filter(Boolean);

  return (
    <section
      id="seasons-episodes-panel"
      data-episode-browser
      className="flex w-full scroll-mt-24 flex-col gap-5"
    >
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <h2 className="flex items-center gap-3 text-3xl font-bold tracking-tight text-foreground">
          <span className="h-8 w-1 rounded-full bg-primary" aria-hidden />
          Episodes
        </h2>
        <nav
          aria-label="Seasons"
          className="-mb-px flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
        >
          {seasonSummaries.map((season) => {
            const isActive = season.seasonNumber === selectedSeason;
            return (
              <button
                key={season.seasonNumber}
                type="button"
                onClick={() => handleSeasonSelect(season.seasonNumber)}
                aria-pressed={isActive}
                className={cn(
                  "shrink-0 whitespace-nowrap border-b-2 px-3 py-2 text-[15px] font-medium transition-colors",
                  isActive
                    ? "border-foreground text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                <span className="block">{season.label}</span>
                {season.subtitle ? (
                  <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
                    {season.subtitle}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>
      </div>

      {parts.length > 1 ? (
        <nav aria-label="Season parts" className="flex flex-wrap gap-2">
          {parts.map((part) => (
            <Button
              key={part.key}
              variant={part.key === activePart?.key ? "default" : "outline"}
              aria-pressed={part.key === activePart?.key}
              onClick={() =>
                setSelectedPart({ season: selectedSeason, key: part.key })
              }
            >
              {part.label}
            </Button>
          ))}
        </nav>
      ) : null}
      {seasonMeta.length > 0 ? (
        <p className="-mt-3 text-sm text-muted-foreground">
          {seasonMeta.join(" \u00b7 ")}
        </p>
      ) : null}

      {seasonOverview ? (
        <p className="line-clamp-3 max-w-5xl text-[15px] leading-relaxed text-muted-foreground">
          {seasonOverview}
        </p>
      ) : null}

      {useEpisodeRanges && episodeRanges.length > 1 ? (
        <nav
          aria-label="Episode ranges"
          className="flex flex-wrap items-center gap-1.5"
        >
          {episodeRanges.map((range) => {
            const isActive = range.key === activeRange?.key;
            return (
              <button
                key={range.key}
                type="button"
                onClick={() => setActiveRangeKey(range.key)}
                aria-pressed={isActive}
                className={cn(
                  "shrink-0 whitespace-nowrap rounded-full border px-3 py-1 text-[13px] font-medium tabular-nums transition-colors",
                  isActive
                    ? "border-foreground bg-foreground text-background"
                    : "border-border/70 bg-card/60 text-muted-foreground hover:text-foreground",
                )}
              >
                {range.start}-{range.end}
              </button>
            );
          })}
        </nav>
      ) : null}

      {showSeasonEpisodeSkeleton &&
      !seasonHasLoadedEpisodes(loadedSeasonDetails, selectedSeason) ? (
        <EpisodeGridSkeleton count={4} />
      ) : seasonEpisodes.length === 0 ? (
        <div className="flex flex-wrap items-center gap-3 py-6">
          <p role="status" className="text-sm text-muted-foreground">
            {selectedSeasonQuery.isError
              ? "Couldn't load episodes for this season. Try again."
              : "No episodes for this season."}
          </p>
          {selectedSeasonQuery.isError ? (
            <Button
              type="button"
              variant="outline"
              disabled={selectedSeasonQuery.isFetching}
              onClick={() => void selectedSeasonQuery.refetch()}
            >
              Retry
            </Button>
          ) : null}
        </div>
      ) : (
        <div
          ref={episodeGridRef}
          style={{ minHeight: episodeGridMinHeight }}
          className="grid grid-cols-1 content-start gap-x-8 gap-y-8 lg:grid-cols-2 lg:gap-x-12"
        >
          {rangeEpisodes.slice(0, visibleEpisodeCount).map((episode) => {
            const thumbnailUrl = resolveEpisodeThumbnailUrl({
              stillPath: episode.still_path,
              kitsuUrl: resolveKitsuThumbnail(episode, selectedSeason),
              fallbackPosterPath: details.poster_path,
              fallbackBackdropPath: details.backdrop_path,
              tmdbImageUrl: tmdbImage.url,
            });
            const kitsuTitle = resolveKitsuTitle(episode, selectedSeason);
            const displayName =
              kitsuTitle &&
              shouldPreferKitsuEpisodeTitle(episode.name, kitsuTitle)
                ? kitsuTitle
                : episodeDisplayTitle(episode.name, episode.episode_number);
            return (
              <StandardEpisodeCard
                key={`${selectedSeason}-${episode.id}`}
                imageUrl={thumbnailUrl}
                episodeNumber={episode.episode_number}
                title={displayName}
                overview={episode.overview}
                runtime={episode.runtime}
                isActive={matchActiveEpisode(episode, selectedSeason)}
                activeRef={setActiveCardRef}
                onPlay={() =>
                  handleEpisodeClick(episode, selectedSeason, { play: true })
                }
              />
            );
          })}
        </div>
      )}

      {hasMoreEpisodes ? (
        <div className="flex flex-col items-center gap-2 pt-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={revealMore}
            className="rounded-full border border-border/70 bg-card/60 text-muted-foreground backdrop-blur-sm hover:text-foreground"
          >
            Load more
          </Button>
        </div>
      ) : null}
    </section>
  );
}
