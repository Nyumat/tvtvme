import "server-only";

import { scrapeFetchText } from "../fetch";
import type { ScrapeMediaInput, ScrapeQuality, ScrapeResult } from "../types";

const ORIGIN = "https://vidly.pro";
const PROVIDER_ID = "vidly" as const;
const REFERER = `${ORIGIN}/`;
const PAGE_TIMEOUT_MS = 12_000;

export const buildVidlyEmbedUrl = (
  input: Pick<
    ScrapeMediaInput,
    "mediaType" | "tmdbId" | "seasonNumber" | "episodeNumber"
  >,
): string | null => {
  if (!Number.isInteger(input.tmdbId) || input.tmdbId <= 0) return null;
  if (input.mediaType === "movie") {
    return `${ORIGIN}/movie/${input.tmdbId}`;
  }
  if (
    !Number.isInteger(input.seasonNumber) ||
    !Number.isInteger(input.episodeNumber) ||
    (input.seasonNumber ?? 0) <= 0 ||
    (input.episodeNumber ?? 0) <= 0
  ) {
    return null;
  }
  return `${ORIGIN}/tv/${input.tmdbId}/${input.seasonNumber}/${input.episodeNumber}`;
};

const streamUrlFrom = (value: string): string | null => {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (
      !/\.m3u8(\?|$)/i.test(url.pathname) &&
      !/\.mp4(\?|$)/i.test(url.pathname)
    ) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
};

/** Vidly server-renders the playlist on a preload link. */
export const parseVidlyEmbed = (html: string): ScrapeQuality[] => {
  const seen = new Set<string>();
  const qualities: ScrapeQuality[] = [];
  const pattern = /<link\s+rel="preload"[^>]*href="(https?:\/\/[^"]+)"[^>]*>/gi;
  for (const match of html.matchAll(pattern)) {
    const url = streamUrlFrom(match[1] ?? "");
    if (!url || seen.has(url)) continue;
    seen.add(url);
    qualities.push({
      label: qualities.length === 0 ? "Auto" : `Source ${qualities.length + 1}`,
      url,
      referer: REFERER,
    });
  }
  return qualities;
};

export async function scrapeVidly(
  input: ScrapeMediaInput,
): Promise<ScrapeResult> {
  const pageUrl = buildVidlyEmbedUrl(input);
  if (!pageUrl) {
    return {
      ok: false,
      providerId: PROVIDER_ID,
      error: "Vidly needs a TMDB id and, for TV, a season and episode",
    };
  }

  let page: { status: number; text: string };
  try {
    page = await scrapeFetchText(
      pageUrl,
      { Accept: "text/html", Referer: REFERER },
      {
        timeoutMs: PAGE_TIMEOUT_MS,
        retryAttempts: 1,
        signal: input.signal,
      },
    );
  } catch (error) {
    return {
      ok: false,
      providerId: PROVIDER_ID,
      error: error instanceof Error ? error.message : "Vidly request failed",
    };
  }

  if (page.status !== 200 || page.text.length < 500) {
    return {
      ok: false,
      providerId: PROVIDER_ID,
      error: `Vidly embed failed (${page.status})`,
    };
  }

  const qualities = parseVidlyEmbed(page.text);
  const streamUrl = qualities[0]?.url;
  if (!streamUrl) {
    return {
      ok: false,
      providerId: PROVIDER_ID,
      error: "Vidly embed had no playable stream",
    };
  }

  return {
    ok: true,
    providerId: PROVIDER_ID,
    streamUrl,
    referer: REFERER,
    qualities,
  };
}
