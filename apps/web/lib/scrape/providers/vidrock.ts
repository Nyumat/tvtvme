import { createDecipheriv } from "node:crypto";
import { cancelResponseBody, scrapeFetch, scrapeFetchText } from "../fetch";
import {
  SCRAPE_PLAY_PROBE_RETRY_ATTEMPTS,
  SCRAPE_PLAY_PROBE_TIMEOUT_MS,
  probeScrapePlaybackPath,
} from "../playback-probe";
import { firstScoredOkInBatches } from "../race-first";
import type { ScrapeMediaInput, ScrapeResult } from "../types";
import { defaultSpokenAudioLang } from "../spoken-audio";
import { looksLikeHlsStreamUrl } from "../stream-url-patterns";
import {
  pickVidrockAudioVersions,
  scoreVidrockCandidate,
  scoreVidrockSource,
  VIDROCK_DEFAULT_LANGUAGE,
  vidrockCandidateIsGoodEnough,
  vidrockLanguageCode,
} from "./vidrock-source-score";

const VIDROCK_ORIGIN = "https://vidrock.net";
export const VIDROCK_SUBTITLE_ORIGIN = "https://sub.vdrk.site";
export { buildVdrkCatalogSubtitleApiUrl as buildVidrockSubtitleApiUrl } from "../subtitles";
export { parseVdrkCatalogSubtitleEntries as parseVidrockSubtitleEntries } from "../subtitles";
export { fetchVdrkCatalogSubtitles as fetchVidrockSubtitles } from "../subtitles";
export const VIDROCK_PLAYABLE_CANDIDATE_BATCH = 3;

/** Static AES-256-GCM key embedded in VidRock frontend bundle. */
const VIDROCK_AES_KEY = Buffer.from(
  "7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f",
  "hex",
);

type VidrockEntry = {
  url?: string | null;
  type?: string | null;
  language?: string | null;
};

type VidrockPayload = Record<string, VidrockEntry | null | undefined>;

type DecryptedSource = {
  name: string;
  type: "hls" | "mp4" | "unknown";
  url: string;
  language: string | null;
};

const buildApiUrl = (input: ScrapeMediaInput): string => {
  if (input.mediaType === "movie") {
    return `${VIDROCK_ORIGIN}/api/movie/${input.tmdbId}`;
  }

  return `${VIDROCK_ORIGIN}/api/tv/${input.tmdbId}/${input.seasonNumber ?? 1}/${input.episodeNumber ?? 1}`;
};

export const decryptVidrockUrl = (token: string): string => {
  const raw = Buffer.from(token, "base64url");
  if (raw.length <= 28) {
    throw new Error("VidRock ciphertext too short");
  }

  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(raw.length - 16);
  const ciphertext = raw.subarray(12, raw.length - 16);
  const decipher = createDecipheriv("aes-256-gcm", VIDROCK_AES_KEY, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");
};

const classifyType = (
  declared: string | null | undefined,
  url: string,
): DecryptedSource["type"] => {
  if (declared === "hls" || looksLikeHlsStreamUrl(url) || /\.m3u8/i.test(url)) {
    return "hls";
  }
  if (declared === "mp4" || /\.mp4(?:[?#]|$)/i.test(url)) {
    return "mp4";
  }
  return "unknown";
};

const sourcePriority = (source: DecryptedSource): number =>
  scoreVidrockSource(source);

const decryptPayload = (payload: VidrockPayload): DecryptedSource[] => {
  const sources: DecryptedSource[] = [];

  for (const [name, entry] of Object.entries(payload)) {
    if (!entry?.url) {
      continue;
    }

    try {
      const url = decryptVidrockUrl(entry.url);
      sources.push({
        name,
        type: classifyType(entry.type, url),
        url,
        language: entry.language?.trim() || null,
      });
    } catch {
      // skip undecryptable slots
    }
  }

  const seen = new Set<string>();
  return sources
    .sort((a, b) => sourcePriority(b) - sourcePriority(a))
    .filter((source) => {
      if (seen.has(source.url)) return false;
      seen.add(source.url);
      return true;
    });
};

const resolveMp4Playlist = async (
  playlistUrl: string,
  signal: AbortSignal,
): Promise<{
  url: string;
  kind: "hls" | "mp4";
  playlistBody?: string;
  resolution?: number;
} | null> => {
  const response = await scrapeFetch(playlistUrl, {
    signal,
    headers: {
      Accept: "application/json,*/*",
      Referer: `${VIDROCK_ORIGIN}/`,
      Origin: VIDROCK_ORIGIN,
    },
    timeoutMs: SCRAPE_PLAY_PROBE_TIMEOUT_MS,
    retryAttempts: SCRAPE_PLAY_PROBE_RETRY_ATTEMPTS,
  });

  if (!response.ok) {
    await cancelResponseBody(response);
    return null;
  }

  const contentType = response.headers.get("content-type") ?? "";
  const body = await response.text();

  if (contentType.includes("json") || body.trimStart().startsWith("[")) {
    try {
      const rows = JSON.parse(body) as Array<{
        resolution?: number;
        url?: string;
      }>;
      const ranked = [...rows]
        .filter((row) => Boolean(row.url))
        .sort((a, b) => (b.resolution ?? 0) - (a.resolution ?? 0));
      const best = ranked[0];
      const url = best?.url;
      return url
        ? {
            url,
            kind: classifyType(undefined, url) === "hls" ? "hls" : "mp4",
            resolution:
              typeof best.resolution === "number" && best.resolution > 0
                ? best.resolution
                : undefined,
          }
        : null;
    } catch {
      return null;
    }
  }

  if (body.includes("#EXTM3U")) {
    return { url: playlistUrl, kind: "hls", playlistBody: body };
  }

  return null;
};

export async function scrapeVidrock(
  input: ScrapeMediaInput,
): Promise<ScrapeResult> {
  const providerId = "vidrock" as const;

  try {
    const api = await scrapeFetchText(
      buildApiUrl(input),
      {
        Accept: "application/json",
        Referer: `${VIDROCK_ORIGIN}/`,
        Origin: VIDROCK_ORIGIN,
      },
      {
        timeoutMs: SCRAPE_PLAY_PROBE_TIMEOUT_MS,
        retryAttempts: SCRAPE_PLAY_PROBE_RETRY_ATTEMPTS,
        signal: input.signal,
      },
    );

    if (api.status !== 200) {
      return {
        ok: false,
        providerId,
        error: `VidRock API failed (${api.status})`,
      };
    }

    let payload: VidrockPayload;
    try {
      payload = JSON.parse(api.text) as VidrockPayload;
    } catch {
      return {
        ok: false,
        providerId,
        error: "VidRock API returned invalid JSON",
      };
    }

    const sources = decryptPayload(payload);
    if (sources.length === 0) {
      return {
        ok: false,
        providerId,
        error: "VidRock returned no decryptable sources",
      };
    }

    // VidRock always starts on English. The Audio menu still lists the rest.
    const preferredCode = VIDROCK_DEFAULT_LANGUAGE;
    const preferredSources = sources.filter(
      (source) => vidrockLanguageCode(source.language) === preferredCode,
    );
    const otherSources = sources.filter(
      (source) => vidrockLanguageCode(source.language) !== preferredCode,
    );

    const probeSource = async (
      source: DecryptedSource,
      candidateSignal: AbortSignal,
    ) => {
      let streamUrl = source.url;
      let kind: "hls" | "mp4" =
        source.type === "mp4" || /\.mp4(?:[?#]|$)/i.test(source.url)
          ? "mp4"
          : "hls";
      let playlistBody: string | undefined;
      let advertisedHeight = 0;

      if (
        source.type === "mp4" &&
        !/\.mp4(?:[?#]|$)/i.test(source.url) &&
        /\/playlist\//i.test(source.url)
      ) {
        const resolved = await resolveMp4Playlist(source.url, candidateSignal);
        if (!resolved) {
          return null;
        }
        streamUrl = resolved.url;
        kind = resolved.kind;
        playlistBody = resolved.playlistBody;
        advertisedHeight = resolved.resolution ?? 0;
      }

      const referer = `${VIDROCK_ORIGIN}/`;
      const measured: { maxVideoHeight?: number } = {};
      const ok = await probeScrapePlaybackPath(
        { url: streamUrl, referer },
        kind,
        { signal: candidateSignal, playlistBody, measured },
      );
      if (!ok) {
        return null;
      }

      const height =
        advertisedHeight > 0
          ? advertisedHeight
          : (measured.maxVideoHeight ?? 0);
      return {
        streamUrl,
        referer,
        height,
        priority: scoreVidrockSource(source),
      };
    };

    const raceSources = (candidates: DecryptedSource[]) =>
      firstScoredOkInBatches(
        candidates,
        probeSource,
        VIDROCK_PLAYABLE_CANDIDATE_BATCH,
        {
          signal: input.signal,
          hedgeDelayMs: 250,
          score: (value) =>
            scoreVidrockCandidate({
              height: value.height,
              priority: value.priority,
            }),
          isGoodEnough: (value) => vidrockCandidateIsGoodEnough(value.height),
        },
      );

    // Each VidRock server is one dubbed file. Probe English first so a
    // taller Hindi encode cannot beat a playable English file.
    // Unlabeled servers stay on the original single race.
    const winner = preferredSources.length
      ? ((await raceSources(preferredSources)) ??
        (await raceSources(otherSources)))
      : await raceSources(sources);

    if (winner) {
      const audioVersions = pickVidrockAudioVersions(sources, {
        language: winner.item.language,
        streamUrl: winner.value.streamUrl,
      });
      const defaultAudioLang = defaultSpokenAudioLang(
        audioVersions,
        winner.item.language,
      );
      // The subtitles endpoint enriches playback after startup. A catalog
      // timeout must not hold an already validated video source for 8 seconds.
      return {
        ok: true,
        providerId,
        streamUrl: winner.value.streamUrl,
        referer: winner.value.referer,
        ...(winner.value.height > 0
          ? { maxVideoHeight: winner.value.height }
          : {}),
        ...(audioVersions.length > 0 ? { audioVersions } : {}),
        ...(defaultAudioLang ? { defaultAudioLang } : {}),
        validated: true,
      };
    }

    return {
      ok: false,
      providerId,
      error: "VidRock sources failed to resolve",
    };
  } catch (error) {
    return {
      ok: false,
      providerId,
      error: error instanceof Error ? error.message : "VidRock scrape failed",
    };
  }
}
