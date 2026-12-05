import "server-only";

import { cancelResponseBody, scrapeFetch } from "../fetch";
import type {
  ScrapeMediaInput,
  ScrapeQuality,
  ScrapeResult,
  ScrapeSubtitle,
} from "../types";

/** Same public JSON API. Later hosts are fallbacks, not extra race entries. */
export const FRAMEXTV_API_ORIGINS = [
  "https://api.framextv.xyz",
  "https://api.framextv.tech",
  "https://api.framextv.cc",
  "https://api.framextv.pro",
] as const;

const SITE_ORIGIN = "https://framextv.cc";
const PROVIDER_ID = "framextv" as const;
const REFERER = `${SITE_ORIGIN}/`;
const API_TIMEOUT_MS = 10_000;

type FramextvSource = {
  url?: string;
  quality?: string;
  type?: string;
  server?: string;
};

type FramextvSubtitle = {
  url?: string;
  label?: string;
  lang?: string;
  language?: string;
  format?: string;
};

type FramextvPayload = {
  sources: FramextvSource[];
  subtitles: FramextvSubtitle[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const httpUrl = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.toString();
  } catch {
    return null;
  }
};

const framextvHeaders = (): Record<string, string> => ({
  Accept: "application/json",
  Origin: SITE_ORIGIN,
  Referer: REFERER,
});

export const buildFramextvStreamUrl = (
  apiOrigin: string,
  input: Pick<
    ScrapeMediaInput,
    "mediaType" | "tmdbId" | "seasonNumber" | "episodeNumber"
  >,
): string | null => {
  if (!Number.isInteger(input.tmdbId) || input.tmdbId <= 0) return null;
  const url = new URL("/api/stream", apiOrigin);
  url.searchParams.set("id", String(input.tmdbId));
  url.searchParams.set("type", input.mediaType);
  if (input.mediaType === "tv") {
    if (
      !Number.isInteger(input.seasonNumber) ||
      !Number.isInteger(input.episodeNumber) ||
      (input.seasonNumber ?? 0) <= 0 ||
      (input.episodeNumber ?? 0) <= 0
    ) {
      return null;
    }
    url.searchParams.set("season", String(input.seasonNumber));
    url.searchParams.set("episode", String(input.episodeNumber));
  }
  return url.toString();
};

const subtitleFormatFromUrl = (url: string): ScrapeSubtitle["format"] => {
  const path = (() => {
    try {
      return new URL(url).pathname;
    } catch {
      return url;
    }
  })();
  if (/\.vtt$/i.test(path)) return "vtt";
  if (/\.srt$/i.test(path)) return "srt";
  if (/\.ass$/i.test(path)) return "ass";
  return undefined;
};

const subtitleLang = (row: FramextvSubtitle): string => {
  const code = row.lang?.trim().toLowerCase();
  if (code && /^[a-z]{2,3}$/.test(code)) return code;
  const language = row.language?.trim().toLowerCase();
  return language || code || "und";
};

export const mapFramextvSubtitles = (
  rows: readonly FramextvSubtitle[] | undefined,
): ScrapeSubtitle[] => {
  const seen = new Set<string>();
  const subtitles: ScrapeSubtitle[] = [];
  for (const row of rows ?? []) {
    const url = httpUrl(row.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const lang = subtitleLang(row);
    const format = subtitleFormatFromUrl(url);
    subtitles.push({
      label: row.label?.trim() || row.language?.trim() || lang,
      language: row.language?.trim() || lang,
      lang,
      url,
      referer: REFERER,
      ...(format ? { format } : {}),
    });
  }
  return subtitles;
};

const sourceKind = (source: FramextvSource): "hls" | "mp4" | null => {
  const type = source.type?.trim().toLowerCase() ?? "";
  const url = source.url ?? "";
  if (type === "mp4" || /\.mp4(?:[?#]|$)/i.test(url)) return "mp4";
  if (type === "hls" || /\.m3u8(?:[?#]|%3F|$)/i.test(url)) return "hls";
  return null;
};

const sourceLabel = (source: FramextvSource, index: number): string =>
  source.quality?.trim() || source.server?.trim() || `Source ${index + 1}`;

export const mapFramextvSources = (
  sources: readonly FramextvSource[] | undefined,
): ScrapeQuality[] => {
  const seen = new Set<string>();
  const ranked: Array<{ kind: "hls" | "mp4"; quality: ScrapeQuality }> = [];
  for (const [index, source] of (sources ?? []).entries()) {
    const url = httpUrl(source.url);
    const kind = sourceKind(source);
    if (!url || !kind || seen.has(url)) continue;
    seen.add(url);
    ranked.push({
      kind,
      quality: {
        label: sourceLabel(source, index),
        url,
        referer: REFERER,
      },
    });
  }
  return ranked
    .sort(
      (left, right) =>
        Number(left.kind !== "hls") - Number(right.kind !== "hls"),
    )
    .map((entry) => entry.quality);
};

const readPayload = (value: unknown): FramextvPayload | null => {
  if (!isRecord(value) || value.success === false) return null;
  return {
    sources: Array.isArray(value.sources)
      ? (value.sources as FramextvSource[])
      : [],
    subtitles: Array.isArray(value.subtitles)
      ? (value.subtitles as FramextvSubtitle[])
      : [],
  };
};

const scrapeOrigin = async (
  apiOrigin: string,
  input: ScrapeMediaInput,
): Promise<ScrapeResult> => {
  const endpoint = buildFramextvStreamUrl(apiOrigin, input);
  if (!endpoint) {
    return {
      ok: false,
      providerId: PROVIDER_ID,
      error: "frameXTV needs a TMDB id and, for TV, a season and episode",
    };
  }

  const response = await scrapeFetch(endpoint, {
    headers: framextvHeaders(),
    timeoutMs: API_TIMEOUT_MS,
    retryAttempts: 1,
    signal: input.signal,
  });

  if (!response.ok) {
    await cancelResponseBody(response);
    return {
      ok: false,
      providerId: PROVIDER_ID,
      error: `frameXTV API failed (${response.status})`,
    };
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return {
      ok: false,
      providerId: PROVIDER_ID,
      error: "frameXTV returned invalid JSON",
    };
  }

  const parsed = readPayload(payload);
  const qualities = parsed ? mapFramextvSources(parsed.sources) : [];
  const streamUrl = qualities[0]?.url;
  if (!parsed || !streamUrl) {
    return {
      ok: false,
      providerId: PROVIDER_ID,
      error: "frameXTV returned no playable streams",
    };
  }

  const subtitles = mapFramextvSubtitles(parsed.subtitles);
  return {
    ok: true,
    providerId: PROVIDER_ID,
    streamUrl,
    referer: REFERER,
    ...(subtitles.length > 0 ? { subtitles } : {}),
    ...(qualities.length > 0 ? { qualities } : {}),
  };
};

export async function scrapeFramextv(
  input: ScrapeMediaInput,
): Promise<ScrapeResult> {
  const endpoint = buildFramextvStreamUrl(FRAMEXTV_API_ORIGINS[0], input);
  if (!endpoint) {
    return {
      ok: false,
      providerId: PROVIDER_ID,
      error: "frameXTV needs a TMDB id and, for TV, a season and episode",
    };
  }

  let lastError = "frameXTV scrape failed";
  for (const apiOrigin of FRAMEXTV_API_ORIGINS) {
    if (input.signal?.aborted) break;
    try {
      const result = await scrapeOrigin(apiOrigin, input);
      if (result.ok) return result;
      lastError = result.error;
    } catch (error) {
      lastError = error instanceof Error ? error.message : lastError;
    }
  }

  return { ok: false, providerId: PROVIDER_ID, error: lastError };
}
