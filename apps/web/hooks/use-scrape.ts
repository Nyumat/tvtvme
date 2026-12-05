"use client";

import { useCallback, useMemo } from "react";
import { toast } from "sonner";

import { useFeatureFlags } from "@/components/providers/feature-flags-provider";
import { usePlaybackResolve } from "@/hooks/use-playback-resolve";
import {
  filterTmdbScrapeProviderIds,
  getTmdbScrapeProviderMenuOrder,
  type SiteFlags,
} from "@/lib/flags/site-flags";
import { TMDB_SCRAPE_PROVIDER_LABELS } from "@/lib/providers/registry";
import {
  SCRAPE_PROVIDER_LABELS,
  scrapeMediaKeyFor,
  type ScrapeAudioVersion,
  type ScrapeMediaInput,
  type ScrapeProviderId,
  type ScrapeQuality,
  type ScrapeSubtitle,
} from "@/lib/scrape/types";
import type { ScrapePlaybackPayload } from "@/lib/playback/to-playable-manifest";
import { spokenLanguageCode } from "@/lib/scrape/spoken-audio";

export type ScrapePlayerStatus = "idle" | "scraping" | "playing" | "error";

export type ScrapeSuccessPayload = {
  providerId: ScrapeProviderId;
  providerName: string;
  playUrl: string;
  streamKind?: "hls" | "dash" | "mp4";
  referer?: string;
  qualities?: ScrapeQuality[];
  subtitles?: ScrapeSubtitle[];
  audioVersions?: ScrapeAudioVersion[];
  defaultAudioLang?: string;
  defaultHardSubLang?: string;
  preferredAudioLang?: string;
  directPlayback?: "hls" | "direct" | "extended";
  directFallbackUrl?: string;
  directStreamName?: string;
  directFileName?: string;
};

type UseScrapeOptions = {
  onAllProvidersFailed?: () => void;
};

export const TMDB_PLAYBACK_MISS_ERROR = "No playable source found.";

export function useScrape(options?: UseScrapeOptions) {
  const flags = useFeatureFlags();
  const onAllProvidersFailed = options?.onAllProvidersFailed;

  const providerOrder = useMemo(
    () => tmdbScrapeProviderOrderFor(flags),
    [flags],
  );

  const mapResult = useCallback(
    (payload: ScrapePlaybackPayload): ScrapeSuccessPayload => ({
      ...payload,
      providerId: payload.providerId as ScrapeProviderId,
      providerName:
        SCRAPE_PROVIDER_LABELS[payload.providerId as ScrapeProviderId] ??
        payload.providerName,
    }),
    [],
  );

  const providerOrderFor = useCallback(() => providerOrder, [providerOrder]);

  return usePlaybackResolve<ScrapeMediaInput, ScrapeSuccessPayload>({
    mediaKeyFor: scrapeMediaKeyFor,
    lookupKeyFor: scrapeLookupKeyFor,
    subtitleRequestFor: scrapeSubtitleRequestFor,
    providerOrderFor,
    providerLabels: TMDB_SCRAPE_PROVIDER_LABELS,
    buildScrapeBody: buildTmdbScrapeBody,
    allFailedError: TMDB_PLAYBACK_MISS_ERROR,
    onAllProvidersFailed,
    onProviderNotice: toast.message,
    mapResult,
  });
}

const tmdbAudioPreference = (input: ScrapeMediaInput): string | undefined =>
  input.preferredAudioLang
    ? (spokenLanguageCode(input.preferredAudioLang) ?? undefined)
    : "en";

export const buildTmdbScrapeBody = (
  input: ScrapeMediaInput,
  providerId: string,
) => ({
  mediaKind: "tmdb" as const,
  providerId,
  mediaType: input.mediaType,
  tmdbId: input.tmdbId,
  seasonNumber: input.seasonNumber,
  episodeNumber: input.episodeNumber,
  preferMultiTrack: input.preferMultiTrack,
  preferredAudioLang: tmdbAudioPreference(input),
  originalAudioLang: input.originalAudioLang
    ? (spokenLanguageCode(input.originalAudioLang) ?? undefined)
    : undefined,
});

/** Off-detail callers must match this order exactly to share a lookup. */
export const tmdbScrapeProviderOrderFor = (flags: SiteFlags): string[] =>
  filterTmdbScrapeProviderIds(flags, getTmdbScrapeProviderMenuOrder(flags));

export const scrapeLookupKeyFor = (input: ScrapeMediaInput): string =>
  [
    scrapeMediaKeyFor(input),
    input.preferMultiTrack ? "multi" : "",
    tmdbAudioPreference(input) ?? "",
    input.originalAudioLang
      ? (spokenLanguageCode(input.originalAudioLang) ?? "")
      : "",
  ].join(":");

export const scrapeSubtitleRequestFor = (input: ScrapeMediaInput) => ({
  mediaType: input.mediaType,
  tmdbId: input.tmdbId,
  seasonNumber: input.seasonNumber,
  episodeNumber: input.episodeNumber,
});

export type UseScrapeReturn = ReturnType<typeof useScrape>;
