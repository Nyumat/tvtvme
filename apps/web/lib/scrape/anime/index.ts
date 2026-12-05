import { scrapeAnimekai } from "./providers/animekai";
import { scrapeAnimegg } from "./providers/animegg";
import { scrapeAnimeonsen } from "./providers/animeonsen";
import { scrapeAllmanga } from "./providers/allmanga";
import { scrapeAnikuro } from "./providers/anikuro";
import { scrapeAnimepahe } from "./providers/animepahe";
import { scrapeAnizone } from "./providers/anizone";
import { scrapeAnipm } from "./providers/anipm";
import { scrapeHentaigasm } from "./providers/hentaigasm";
import { scrapeHentaini } from "./providers/hentaini";
import { scrapeKickassanime } from "./providers/kickassanime";
import { scrapeJustanime } from "./providers/justanime";
import { scrapeKyren } from "./providers/kyren";
import { scrapeWco } from "./providers/wco";
import { scrapeAnimetvplus } from "./providers/animetvplus";
import { scrapeAnikino } from "./providers/anikino";
import {
  ANIME_SCRAPE_PROVIDER_LABELS,
  ANIME_SCRAPE_PROVIDER_ORDER,
  type AnimeScrapeInput,
  type AnimeScrapeProviderId,
  type AnimeScrapeResult,
} from "./types";
import { attachSubtitlesToQualities } from "../linked-config";
import { stampDonorSubtitles } from "../subtitle-harvest";
import { isScrapeAborted } from "../abort";
import { probeScrapePlaybackPath } from "../playback-probe";

const ANIME_SCRAPERS: Record<
  AnimeScrapeProviderId,
  (input: AnimeScrapeInput) => Promise<AnimeScrapeResult>
> = {
  anizone: scrapeAnizone,
  anipm: scrapeAnipm,
  hentaigasm: scrapeHentaigasm,
  kickassanime: scrapeKickassanime,
  animekai: scrapeAnimekai,
  animeonsen: scrapeAnimeonsen,
  allmanga: scrapeAllmanga,
  animegg: scrapeAnimegg,
  wco: scrapeWco,
  justanime: scrapeJustanime,
  kyren: scrapeKyren,
  anikino: scrapeAnikino,
  anikuro: scrapeAnikuro,
  animepahe: scrapeAnimepahe,
  hentaini: scrapeHentaini,
  animetvplus: scrapeAnimetvplus,
};

export async function scrapeAnimeProvider(
  providerId: AnimeScrapeProviderId,
  input: AnimeScrapeInput,
): Promise<AnimeScrapeResult> {
  if (isScrapeAborted(input.signal)) {
    return {
      ok: false,
      providerId,
      error: "Request aborted",
    };
  }

  const scraper = ANIME_SCRAPERS[providerId];
  const result = await scraper(input);

  if (!result.ok) {
    return result;
  }

  if (isScrapeAborted(input.signal)) {
    return {
      ok: false,
      providerId,
      error: "Request aborted",
    };
  }

  let next = result;

  if (!result.validated) {
    const playProbeOk = await probeScrapePlaybackPath(
      {
        url: next.streamUrl,
        referer: next.referer,
        refresh: next.playbackRefresh,
        cookies: next.cookies,
      },
      next.streamKind,
      { signal: input.signal },
    );
    if (!playProbeOk) {
      return {
        ok: false,
        providerId,
        error: "Stream failed playback-path probe",
      };
    }
  }

  if (next.subtitles?.length) {
    next = {
      ...next,
      subtitles: stampDonorSubtitles(next.subtitles, {
        referer: next.referer,
        source: ANIME_SCRAPE_PROVIDER_LABELS[providerId],
      }),
    };
  }

  if (isScrapeAborted(input.signal)) {
    return {
      ok: false,
      providerId,
      error: "Request aborted",
    };
  }

  // Catalog subtitles and track discovery are optional. The resolver fetches
  // catalog tracks after committing this validated source; engines discover
  // native HLS tracks from the playlist they load for playback.
  const qualities = attachSubtitlesToQualities(next.qualities, next.subtitles);
  if (qualities !== next.qualities) {
    next = { ...next, qualities };
  }

  return next;
}

export async function scrapeAllAnimeProviders(
  input: AnimeScrapeInput,
  providerIds: readonly AnimeScrapeProviderId[] = ANIME_SCRAPE_PROVIDER_ORDER,
): Promise<AnimeScrapeResult> {
  for (const providerId of providerIds) {
    if (isScrapeAborted(input.signal)) {
      return {
        ok: false,
        providerId,
        error: "Request aborted",
      };
    }

    const result = await scrapeAnimeProvider(providerId, input);
    if (result.ok) {
      return result;
    }
  }

  return {
    ok: false,
    providerId: providerIds[providerIds.length - 1] ?? "anizone",
    error: "All anime providers exhausted",
  };
}

export async function scrapeAnimeProviderWithFallback(
  providerId: AnimeScrapeProviderId,
  input: AnimeScrapeInput,
): Promise<AnimeScrapeResult> {
  const requested = await scrapeAnimeProvider(providerId, input);
  if (requested.ok) {
    return requested;
  }

  const fallback = await scrapeAllAnimeProviders(
    input,
    ANIME_SCRAPE_PROVIDER_ORDER.filter((candidate) => candidate !== providerId),
  );

  return fallback.ok
    ? {
        ...fallback,
        fallbackFrom: { providerId, error: requested.error },
      }
    : fallback;
}

export {
  ANIME_SCRAPE_PROVIDER_LABELS,
  ANIME_SCRAPE_PROVIDER_OPTIONS,
  ANIME_SCRAPE_PROVIDER_ORDER,
} from "./types";
export type {
  AnimeScrapeInput,
  AnimeScrapeProviderId,
  AnimeScrapeResult,
} from "./types";
