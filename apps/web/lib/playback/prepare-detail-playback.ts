import type { QueryClient } from "@tanstack/react-query";

import {
  buildTmdbScrapeBody,
  scrapeLookupKeyFor,
  tmdbScrapeProviderOrderFor,
} from "@/hooks/use-scrape";
import { probeCapSession } from "@/lib/cap/client";
import { prefetchDirectPlaybackPlayer } from "@/lib/direct/prefetch-playback-player";
import { prefetchDirectStreamDiscovery } from "@/lib/direct/stream-discovery-cache";
import { resolveEffectiveSettings } from "@/lib/flags/effective-settings";
import {
  isTmdbScrapeProviderEnabled,
  type SiteFlags,
} from "@/lib/flags/site-flags";
import { createProviderLookupRunner } from "@/lib/playback/provider-lookup";
import {
  buildSourceLookupKey,
  sourceLookupCache,
} from "@/lib/playback/source-lookup-cache";
import { tvPlayTargetQueryOptions } from "@/lib/playback/tv-play-target-query";
import { canPrefetchPlayback } from "@/lib/player/prefetch-policy";
import { warmScrapePlaybackStart } from "@/lib/scrape/client-playback-warm";
import { buildPinnedProviderResolveOrder } from "@/lib/scrape/next-provider";
import { prefetchMoviScrapePlayer } from "@/lib/scrape/prefetch-scrape-player";
import {
  SCRAPE_PROVIDER_OPTIONS,
  type ScrapeMediaInput,
} from "@/lib/scrape/types";
import { isScrapeServer } from "@/lib/stores/playback-mode-store";
import { isDirectPlaybackEligible } from "@/lib/tv-playback-tmdb-id";
import { episodeNumberForProviders } from "@/lib/tv-provider-episode";
import type { LocalTvWatchCoords } from "@/lib/tv-watch-target";

export type DetailPlayIntent = {
  href: string;
  mediaType: "movie" | "tv";
  contentId: number;
  localCoords?: LocalTvWatchCoords | null;
};

export type PrepareDetailPlaybackOptions = {
  flags: SiteFlags;
  queryClient: QueryClient;
  /** Click/press: survive navigation and warm media. Hover: lookup only. */
  commit: boolean;
};

/** Matches the detail hero's prefetch budget. */
const PREPARE_TIMEOUT_MS = 15_000;

type ActivePreparation = {
  href: string;
  committed: boolean;
  controller: AbortController;
};

let active: ActivePreparation | null = null;

const pathOf = (href: string): string => href.split(/[?#]/)[0] ?? href;

/** Mirrors the hero's default route before any user server choice exists. */
const usesDirectRoute = (
  flags: SiteFlags,
  intent: DetailPlayIntent,
): boolean => {
  if (
    !flags.directScrapeProviderAvailable ||
    !isDirectPlaybackEligible({
      directScrapeProviderAvailable: flags.directScrapeProviderAvailable,
      mediaType: intent.mediaType,
      mediaId: intent.contentId,
      isAdultAnime: false,
      resolvedTmdbTvId: intent.mediaType === "tv" ? intent.contentId : null,
    })
  ) {
    return false;
  }
  return SCRAPE_PROVIDER_OPTIONS.filter((option) =>
    isTmdbScrapeProviderEnabled(flags, option.providerId),
  ).every((option) => option.providerId === "direct");
};

const resolveSourceInput = async (
  intent: DetailPlayIntent,
  queryClient: QueryClient,
  commit: boolean,
): Promise<ScrapeMediaInput | null> => {
  if (intent.mediaType === "movie") {
    return { mediaType: "movie", tmdbId: intent.contentId };
  }
  // Anime cards may carry a different id than the detail route, and the hero
  // resolves anime provider identity itself.
  if (!intent.href.startsWith("/tvshows/") || !intent.localCoords) {
    return null;
  }

  const target = await queryClient.fetchQuery(
    tvPlayTargetQueryOptions(queryClient, {
      contentId: intent.contentId,
      pagePathname: pathOf(intent.href),
      coords: intent.localCoords ?? null,
    }),
  );
  // A TMDB show can still switch to an anime chain in the hero, so only a
  // committed press pays for a provider lookup.
  if (target.kind !== "ready" || !commit) {
    return null;
  }
  return {
    mediaType: "tv",
    tmdbId: intent.contentId,
    seasonNumber: target.seasonNumber,
    episodeNumber: episodeNumberForProviders(
      target.seasonEpisodes,
      target.episode.episode_number,
    ),
  };
};

const runPreparation = async (
  intent: DetailPlayIntent,
  { flags, queryClient }: PrepareDetailPlaybackOptions,
  preparation: ActivePreparation,
): Promise<void> => {
  const { signal } = preparation.controller;
  const input = await resolveSourceInput(
    intent,
    queryClient,
    preparation.committed,
  );
  if (!input || signal.aborted || !(await probeCapSession()) || signal.aborted)
    return;

  if (usesDirectRoute(flags, intent)) {
    const cancel = prefetchDirectStreamDiscovery(
      input.mediaType === "tv"
        ? {
            mediaType: "tv",
            tmdbId: input.tmdbId,
            season: input.seasonNumber ?? 0,
            episode: input.episodeNumber ?? 0,
          }
        : { mediaType: "movie", tmdbId: input.tmdbId },
    );
    signal.addEventListener("abort", cancel, { once: true });
    return;
  }

  const providerOrder = buildPinnedProviderResolveOrder(
    tmdbScrapeProviderOrderFor(flags),
  );
  if (providerOrder.length === 0) return;

  const outcome = await sourceLookupCache.lookup(
    buildSourceLookupKey({
      lookupKey: scrapeLookupKeyFor(input),
      providerOrder,
    }),
    createProviderLookupRunner({
      providerOrder,
      buildBody: (providerId) => buildTmdbScrapeBody(input, providerId),
    }),
    { signal },
  );
  const payload = outcome.winner?.payload;
  if (payload && preparation.committed && !signal.aborted) {
    const cancelWarm = warmScrapePlaybackStart(
      payload.playUrl,
      payload.streamKind,
    );
    if (cancelWarm)
      signal.addEventListener("abort", cancelWarm, { once: true });
  }
};

/**
 * Starts the destination hero's source lookup before navigation. The hero
 * joins it through the shared lookup cache when its key matches; one
 * speculative target runs at a time and a committed press outlives unmount.
 */
export const prepareDetailPlayback = (
  intent: DetailPlayIntent,
  options: PrepareDetailPlaybackOptions,
): void => {
  if (
    typeof window === "undefined" ||
    !intent.href.startsWith("/") ||
    !Number.isInteger(intent.contentId) ||
    intent.contentId <= 0 ||
    options.flags.maintenanceMode ||
    !canPrefetchPlayback() ||
    !isScrapeServer(resolveEffectiveSettings(options.flags).selectedServer)
  ) {
    return;
  }

  if (active?.href === intent.href && !active.controller.signal.aborted) {
    if (options.commit && !active.committed) {
      active.controller.abort();
    } else {
      return;
    }
  } else if (active && !active.committed) {
    active.controller.abort();
  }

  prefetchDirectPlaybackPlayer();
  if (options.flags.experienceDefaults.playerEngine === "movi") {
    prefetchMoviScrapePlayer();
  }

  const preparation: ActivePreparation = {
    href: intent.href,
    committed: options.commit,
    controller: new AbortController(),
  };
  active = preparation;
  // Also releases direct-discovery and media-warm subscriptions, which only
  // end on abort; the hero holds its own subscription by then.
  setTimeout(() => preparation.controller.abort(), PREPARE_TIMEOUT_MS);
  void runPreparation(intent, options, preparation).catch(() => undefined);
};
