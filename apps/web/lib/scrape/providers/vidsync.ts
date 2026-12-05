import "server-only";

import { scrapeFetch } from "../fetch";
import { firstOkInBatches } from "../race-first";
import type { ScrapeMediaInput, ScrapeResult } from "../types";

const PROVIDER_ID = "vidsync" as const;
const VIDSYNC_ORIGIN = "https://www.vidsync.pro";
const SHARD_TIMEOUT_MS = 8_000;

/** Workers that answered `/api/core/streams` without the apex Cloudflare wall. */
export const VIDSYNC_SHARDS = [
  "https://vidsync-shard.vs-deals21.workers.dev",
  "https://vidsync-shard.vs-deals19.workers.dev",
  "https://vidsync-shard.vs-deals20.workers.dev",
  "https://vidsync-shard.vs-deals23.workers.dev",
  "https://vidsync-shard.vs-deals28.workers.dev",
  "https://vidsync-shard.vs-deals29.workers.dev",
  "https://vidsync-shard.vidsync-deals32.workers.dev",
  "https://vidsync-shard.vs-deals24.workers.dev",
] as const;

type VidsyncHeaders = {
  Referer?: string;
  referer?: string;
};

type VidsyncSource = {
  url?: string;
  quality?: string;
  label?: string;
  audioLanguage?: string;
  audioLabel?: string;
  headers?: VidsyncHeaders;
  streamHeaders?: VidsyncHeaders;
};

export type VidsyncEnglishSource = {
  streamUrl: string;
  referer: string;
  maxVideoHeight: number;
};

export const buildVidsyncStreamsUrl = (
  origin: string,
  input: Pick<
    ScrapeMediaInput,
    "mediaType" | "tmdbId" | "seasonNumber" | "episodeNumber"
  >,
): string => {
  const params = new URLSearchParams({
    type: input.mediaType,
    id: String(input.tmdbId),
    season: String(input.mediaType === "tv" ? (input.seasonNumber ?? 1) : 1),
    episode: String(input.mediaType === "tv" ? (input.episodeNumber ?? 1) : 1),
    audio: "english",
  });
  return `${origin}/api/core/streams?${params.toString()}`;
};

const vidsyncHeight = (source: VidsyncSource): number => {
  const labeled = source.quality?.match(/(2160|1080|720|480|360)/)?.[1];
  if (labeled) return Number(labeled);
  const path = source.url?.match(/\/(2160|1080|720|480|360)\//)?.[1];
  return path ? Number(path) : 0;
};

const vidsyncIsEnglish = (source: VidsyncSource): boolean => {
  if (source.audioLanguage?.toLowerCase() === "en") return true;
  return /\benglish\b/i.test(
    `${source.audioLabel ?? ""} ${source.label ?? ""}`,
  );
};

const vidsyncIsDirect = (url: string): boolean => {
  try {
    return !new URL(url).hostname.endsWith(".workers.dev");
  } catch {
    return false;
  }
};

const vidsyncReferer = (source: VidsyncSource): string => {
  const headers = source.streamHeaders ?? source.headers;
  return headers?.Referer ?? headers?.referer ?? `${VIDSYNC_ORIGIN}/`;
};

/** English file at 720p or taller. An unlabeled master is the fallback. */
export const pickVidsyncEnglishSource = (
  payload: unknown,
): VidsyncEnglishSource | null => {
  if (!payload || typeof payload !== "object") return null;
  const sources = (payload as { sources?: unknown }).sources;
  if (!Array.isArray(sources)) return null;

  const english = sources.filter(
    (source): source is VidsyncSource & { url: string } => {
      if (!source || typeof source !== "object") return false;
      const row = source as VidsyncSource;
      return (
        typeof row.url === "string" &&
        row.url.startsWith("https://") &&
        vidsyncIsEnglish(row)
      );
    },
  );
  if (english.length === 0) return null;

  const tall = english.filter((source) => vidsyncHeight(source) >= 720);
  const masters = english.filter((source) => vidsyncHeight(source) === 0);
  const pool = tall.length > 0 ? tall : masters.length > 0 ? masters : english;

  const score = (source: VidsyncSource & { url: string }): number => {
    const height = vidsyncHeight(source);
    const tall = height >= 720;
    const direct = vidsyncIsDirect(source.url);
    return (tall ? 1_000_000 : 0) + (direct && tall ? 100_000 : 0) + height;
  };
  const best = pool.reduce((current, candidate) =>
    score(candidate) > score(current) ? candidate : current,
  );

  return {
    streamUrl: best.url,
    referer: vidsyncReferer(best),
    maxVideoHeight: vidsyncHeight(best),
  };
};

const readVidsyncShard = async (
  origin: string,
  input: ScrapeMediaInput,
  signal: AbortSignal,
): Promise<VidsyncEnglishSource | null> => {
  try {
    const response = await scrapeFetch(buildVidsyncStreamsUrl(origin, input), {
      headers: {
        Accept: "application/json",
        Referer: `${VIDSYNC_ORIGIN}/`,
      },
      timeoutMs: SHARD_TIMEOUT_MS,
      retryAttempts: 1,
      signal,
    });
    if (!response.ok) return null;
    return pickVidsyncEnglishSource(await response.json());
  } catch {
    return null;
  }
};

export async function scrapeVidsync(
  input: ScrapeMediaInput,
): Promise<ScrapeResult> {
  if (!Number.isInteger(input.tmdbId) || input.tmdbId <= 0) {
    return {
      ok: false,
      providerId: PROVIDER_ID,
      error: "VidSync needs a TMDB id",
    };
  }

  try {
    const found = await firstOkInBatches(
      VIDSYNC_SHARDS,
      (origin, signal) => readVidsyncShard(origin, input, signal),
      2,
      { signal: input.signal },
    );
    if (!found) {
      return {
        ok: false,
        providerId: PROVIDER_ID,
        error: "VidSync returned no English stream",
      };
    }

    return {
      ok: true,
      providerId: PROVIDER_ID,
      streamUrl: found.value.streamUrl,
      referer: found.value.referer,
      audioLanguages: ["en"],
      defaultAudioLang: "en",
      ...(found.value.maxVideoHeight > 0
        ? { maxVideoHeight: found.value.maxVideoHeight }
        : {}),
    };
  } catch (error) {
    return {
      ok: false,
      providerId: PROVIDER_ID,
      error: error instanceof Error ? error.message : "VidSync scrape failed",
    };
  }
}
