import { attachSubtitlesToQualities } from "./linked-config";
import { scrapeVidSrc } from "./providers/vidsrc";
import { scrapeVidrock } from "./providers/vidrock";
import { scrapeBingr } from "./providers/bingr";
import { scrapeVidlink } from "./providers/vidlink";
import { scrapeVidNest } from "./providers/vidnest";
import { scrapeKisskh } from "./providers/kisskh";
import { scrapeMoviesapi } from "./providers/moviesapi";
import { scrapeDirect } from "./providers/direct";
import { scrapeXPass } from "./providers/xpass";
import { scrapeHexa } from "./providers/hexa";
import { scrapeCineruv } from "./providers/cineruv";
import { scrapeVidzee } from "./providers/vidzee";
import { scrapeFramextv } from "./providers/framextv";
import { scrapeVidly } from "./providers/vidly";
import { scrapeVidsync } from "./providers/vidsync";
import { probeScrapePlaybackPath } from "./playback-probe";
import { scrapeNow } from "./stage-timing";
import type { ScrapeMediaInput, ScrapeProviderId, ScrapeResult } from "./types";
import { SCRAPE_PROVIDER_ORDER } from "./types";
import { looksLikeStreamUrl, type StreamKind } from "./stream-url-patterns";
import {
  isFreshVidnestSignedUrl,
  isVidnestClientOnlyCdn,
} from "./vidnest-shared";

type TmdbScraper = (input: ScrapeMediaInput) => Promise<ScrapeResult>;

const SCRAPERS: Record<ScrapeProviderId, TmdbScraper> = {
  direct: scrapeDirect,
  vidsrc: scrapeVidSrc,
  "2embed": scrapeXPass,
  vidrock: scrapeVidrock,
  bingr: scrapeBingr,
  vidlink: scrapeVidlink,
  vidnest: scrapeVidNest,
  moviesapi: scrapeMoviesapi,
  kisskh: scrapeKisskh,
  hexa: scrapeHexa,
  cineruv: scrapeCineruv,
  vidzee: scrapeVidzee,
  framextv: scrapeFramextv,
  vidly: scrapeVidly,
  vidsync: scrapeVidsync,
};

const resolveScraper = (providerId: ScrapeProviderId): TmdbScraper =>
  SCRAPERS[providerId];

const inferTmdbStreamKind = (streamUrl: string): StreamKind => {
  if (looksLikeStreamUrl(streamUrl, "dash")) {
    return "dash";
  }
  if (looksLikeStreamUrl(streamUrl, "mp4")) {
    return "mp4";
  }
  return "hls";
};

const isDirectScrapeProvider = (
  providerId: ScrapeProviderId,
): providerId is "direct" => providerId === "direct";

/**
 * resolves a validated playable source only. fallback subtitles and hls track
 * counts are left to the client (`/api/scrape/subtitles`, active engine tracks)
 * so they never delay startup.
 */
export async function scrapeProvider(
  providerId: ScrapeProviderId,
  input: ScrapeMediaInput,
): Promise<ScrapeResult> {
  const scraper = resolveScraper(providerId);
  const providerStartedAt = scrapeNow();
  const result = await scraper(input);
  input.timing?.since("provider", providerStartedAt);

  if (!result.ok) {
    return result;
  }

  let next = result;
  const streamKind = inferTmdbStreamKind(result.streamUrl);

  if (!isDirectScrapeProvider(providerId)) {
    if (isVidnestClientOnlyCdn(next.streamUrl)) {
      if (!isFreshVidnestSignedUrl(next.streamUrl)) {
        return {
          ok: false,
          providerId,
          error: "VidNest signed stream URL is missing or expired",
        };
      }
    } else if (!result.validated) {
      const validationStartedAt = scrapeNow();
      const measured: {
        maxVideoHeight?: number;
        audioLanguages?: string[];
        /** Same rendition the probe proved. Set only with that rendition's height. */
        playableUrl?: string;
      } = {};
      const playProbeOk = await probeScrapePlaybackPath(
        {
          url: next.streamUrl,
          referer: next.referer,
          refresh: next.playbackRefresh,
        },
        streamKind,
        { signal: input.signal, measured },
      );
      input.timing?.since("validation", validationStartedAt);
      if (!playProbeOk) {
        return {
          ok: false,
          providerId,
          error: "Stream failed playback-path probe",
        };
      }
      if (
        typeof measured.maxVideoHeight === "number" &&
        measured.maxVideoHeight > 0
      ) {
        next = { ...next, maxVideoHeight: measured.maxVideoHeight };
      }
      if (measured.audioLanguages?.length) {
        next = { ...next, audioLanguages: measured.audioLanguages };
      }
      if (
        measured.playableUrl?.startsWith("https://") &&
        measured.playableUrl.includes(".m3u8")
      ) {
        next = { ...next, streamUrl: measured.playableUrl };
      }
    }
  }

  if (!(typeof next.maxVideoHeight === "number" && next.maxVideoHeight > 0)) {
    let folder = 0;
    try {
      const match = new URL(next.streamUrl).pathname.match(
        /\/(2160|1080|720|480|360)p?\//i,
      );
      folder = match?.[1] ? Number.parseInt(match[1], 10) : 0;
    } catch {
      folder = 0;
    }
    if (folder > 0) {
      next = { ...next, maxVideoHeight: folder };
    }
  }

  const qualities = attachSubtitlesToQualities(next.qualities, next.subtitles);
  if (qualities !== next.qualities) {
    next = { ...next, qualities };
  }

  return next;
}

export async function scrapeAllProviders(
  input: ScrapeMediaInput,
  providerIds: readonly ScrapeProviderId[] = SCRAPE_PROVIDER_ORDER,
): Promise<ScrapeResult> {
  for (const providerId of providerIds) {
    const result = await scrapeProvider(providerId, input);
    if (result.ok) {
      return result;
    }
  }

  return {
    ok: false,
    providerId: providerIds[providerIds.length - 1] ?? "vidsrc",
    error: "All providers exhausted",
  };
}

export { SCRAPE_PROVIDER_ORDER } from "./types";
