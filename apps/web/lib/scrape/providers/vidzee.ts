import "server-only";

import { scrapeFetch } from "../fetch";
import { spokenLanguageCode } from "../spoken-audio";
import type { ScrapeMediaInput, ScrapeResult } from "../types";

const VIDZEE_API = "https://core.vidzee.wtf";
const VIDZEE_ORIGIN = "https://player.vidzee.wtf";
/** English file at 720p or higher. `peak` is a PNG decoy advertised as 1080. `e=1` is WASM ciphertext. */
const VIDZEE_SERVER = "v6:English";
const PROVIDER_ID = "vidzee" as const;
const API_TIMEOUT_MS = 8_000;

export const vidzeeScrapeHeaders = (): Record<string, string> => ({
  Accept: "application/json",
  Referer: `${VIDZEE_ORIGIN}/`,
});

export const buildVidzeeStreamsUrl = (
  input: Pick<
    ScrapeMediaInput,
    "mediaType" | "tmdbId" | "seasonNumber" | "episodeNumber"
  >,
): string | null => {
  if (!Number.isInteger(input.tmdbId) || input.tmdbId <= 0) return null;
  const server = encodeURIComponent(VIDZEE_SERVER);
  if (input.mediaType === "movie") {
    return `${VIDZEE_API}/streams/movie/${input.tmdbId}?s=${server}`;
  }
  if (
    !Number.isInteger(input.seasonNumber) ||
    !Number.isInteger(input.episodeNumber) ||
    (input.seasonNumber ?? 0) <= 0 ||
    (input.episodeNumber ?? 0) <= 0
  ) {
    return null;
  }
  return `${VIDZEE_API}/streams/tv/${input.tmdbId}/${input.seasonNumber}/${input.episodeNumber}?s=${server}`;
};

const refererFromHeaders = (headers: unknown): string | undefined => {
  if (!headers || typeof headers !== "object") return undefined;
  const record = headers as Record<string, unknown>;
  const value = record.Referer ?? record.referer;
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
};

/** Labeled English HLS whose path names 720, 1080, or 2160. */
export const parseVidzeeStream = (
  payload: unknown,
):
  | {
      streamUrl: string;
      referer: string;
      maxVideoHeight: number;
      audioLanguages: ["en"];
    }
  | { error: string } => {
  if (!payload || typeof payload !== "object") {
    return { error: "Vidzee returned invalid JSON" };
  }
  const record = payload as Record<string, unknown>;
  if (typeof record.error === "string" && record.error) {
    return { error: `Vidzee ${record.error}` };
  }
  const language = spokenLanguageCode(
    typeof record.language === "string" ? record.language : undefined,
  );
  if (language !== "en") {
    return { error: "Vidzee stream is not English" };
  }
  if (typeof record.url !== "string") {
    return { error: "Vidzee returned no stream URL" };
  }

  let url: URL;
  try {
    url = new URL(record.url);
  } catch {
    return { error: "Vidzee stream URL is invalid" };
  }
  if (
    url.protocol !== "https:" ||
    !url.pathname.toLowerCase().endsWith(".m3u8")
  ) {
    return { error: "Vidzee stream is not an HLS playlist" };
  }
  const host = url.hostname.toLowerCase();
  if (
    host === "vercetti.org" ||
    host.endsWith(".vercetti.org") ||
    host.includes("bigtits") ||
    /bigtits/i.test(url.pathname)
  ) {
    return { error: "Vidzee returned a decoy playlist" };
  }
  const heightMatch = url.pathname.match(/\/(2160|1080|720)\//);
  const maxVideoHeight = heightMatch ? Number(heightMatch[1]) : 0;
  if (maxVideoHeight < 720) {
    return { error: "Vidzee stream is below 720p" };
  }

  return {
    streamUrl: url.toString(),
    referer: refererFromHeaders(record.headers) ?? `${VIDZEE_ORIGIN}/`,
    maxVideoHeight,
    audioLanguages: ["en"],
  };
};

export async function scrapeVidzee(
  input: ScrapeMediaInput,
): Promise<ScrapeResult> {
  const apiUrl = buildVidzeeStreamsUrl(input);
  if (!apiUrl) {
    return {
      ok: false,
      providerId: PROVIDER_ID,
      error: "Vidzee needs a TMDB id and, for TV, a season and episode",
    };
  }

  try {
    const response = await scrapeFetch(apiUrl, {
      headers: vidzeeScrapeHeaders(),
      timeoutMs: API_TIMEOUT_MS,
      retryAttempts: 1,
      signal: input.signal,
    });
    if (!response.ok) {
      return {
        ok: false,
        providerId: PROVIDER_ID,
        error: `Vidzee API failed (${response.status})`,
      };
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return {
        ok: false,
        providerId: PROVIDER_ID,
        error: "Vidzee returned invalid JSON",
      };
    }

    const parsed = parseVidzeeStream(payload);
    if ("error" in parsed) {
      return { ok: false, providerId: PROVIDER_ID, error: parsed.error };
    }

    return {
      ok: true,
      providerId: PROVIDER_ID,
      streamUrl: parsed.streamUrl,
      referer: parsed.referer,
      maxVideoHeight: parsed.maxVideoHeight,
      audioLanguages: parsed.audioLanguages,
      defaultAudioLang: "en",
      qualities: [
        {
          label: `${parsed.maxVideoHeight}p`,
          url: parsed.streamUrl,
          referer: parsed.referer,
        },
      ],
    };
  } catch (error) {
    return {
      ok: false,
      providerId: PROVIDER_ID,
      error: error instanceof Error ? error.message : "Vidzee scrape failed",
    };
  }
}
