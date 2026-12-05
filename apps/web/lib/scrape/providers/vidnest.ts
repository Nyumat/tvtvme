import { cancelResponseBody, scrapeFetch, scrapeFetchText } from "../fetch";
import { attachSubtitlesToQualities, dedupeSubtitles } from "../linked-config";
import {
  SCRAPE_PLAY_PROBE_RETRY_ATTEMPTS,
  SCRAPE_PLAY_PROBE_TIMEOUT_MS,
  probeScrapePlaybackPath,
} from "../playback-probe";
import { firstOkInBatches } from "../race-first";
import {
  defaultSpokenAudioLang,
  pickSpokenAudioVersions,
  spokenLanguageCode,
} from "../spoken-audio";
import type { ScrapeMediaInput, ScrapeQuality, ScrapeResult } from "../types";
import {
  VIDNEST_NEW_API_ORIGIN,
  appendVidnestStreamNonce,
  parseVidnestApiBody,
} from "../vidnest-stream-nonce";
import {
  buildVidnestMediaPath,
  extractVidnestCaptions,
  extractVidnestStreams,
  isFreshVidnestSignedUrl,
  isVidnestClientOnlyCdn,
  mapVidnestCaptions,
  refererForVidnestStream,
} from "../vidnest-shared";

const VIDNEST_REFERER = "https://vidnest.fun/";

export const VIDNEST_PLAYABLE_CANDIDATE_LIMIT = 4;
export const VIDNEST_PLAYABLE_CANDIDATE_BATCH = 2;
export const VIDNEST_EXTRA_QUALITIES = 3;
/**
 * Larger than HLS plus a 2160p label. Spoken English stays ahead of Hindi,
 * an unlabeled file, and any other dub.
 */
const VIDNEST_ENGLISH_SCORE_BONUS = 8;
/** Feature-length MP4s are far larger. MovieBox stubs for missing titles are ~1MB. */
export const VIDNEST_MIN_MP4_BYTES = 8 * 1024 * 1024;

export const readVidnestContentLength = (headers: {
  get(name: string): string | null;
}): number | null => {
  const range = headers.get("content-range");
  const total = range?.match(/\/(\d+)\s*$/)?.[1];
  if (total) {
    const parsed = Number.parseInt(total, 10);
    return Number.isFinite(parsed) ? parsed : null;
  }

  const length = headers.get("content-length");
  if (!length) {
    return null;
  }

  const parsed = Number.parseInt(length, 10);
  return Number.isFinite(parsed) ? parsed : null;
};

export const isUndersizedVidnestMp4 = (bytes: number | null): boolean =>
  bytes !== null && bytes < VIDNEST_MIN_MP4_BYTES;

/** Order: reliable TMDB resolvers first (live-checked), flaky/title-gated last. */
export const VIDNEST_SCRAPE_RESOLVERS = [
  "ophim",
  "movies5f",
  "hollymoviehd",
  "moviebox",
  "allmovies",
  "flixhq",
  "onehd",
  "rpmvid",
  "yflix",
  "rogflix",
  "klikxxi",
] as const;

type RankedVidnestCandidate = {
  streamUrl: string;
  referer: string;
  label: string;
  language?: string | null;
  subtitles?: ScrapeQuality["subtitles"];
  score: number;
};

type VidnestResolverResult = {
  status?: number;
  candidates: RankedVidnestCandidate[];
};

const scoreStream = (url: string, language?: string): number => {
  let score = 0;
  if (
    /\.m3u8(?:[?#]|$)/i.test(url) ||
    /cf-master/i.test(url) ||
    /\/hls\//i.test(url)
  ) {
    score += 4;
  }
  if (/h265|hevc|\.mpd(?:[?#]|$)/i.test(url)) {
    score -= 8;
  }
  if (/\.mp4(?:[?#]|$)/i.test(url)) {
    score += 1;
  }
  const heightMatch = language?.match(/(\d{3,4})p/i);
  if (heightMatch?.[1]) {
    score += Number.parseInt(heightMatch[1], 10) / 1000;
  }
  if (spokenLanguageCode(language) === "en") {
    score += VIDNEST_ENGLISH_SCORE_BONUS;
  } else if (/^(?:main|auto)(?:[-_]|$)/i.test(language ?? "")) {
    score += 2;
  }
  return score;
};

const vidnestStreamKind = (streamUrl: string): "mp4" | "hls" =>
  /\.mp4(?:[?#]|$)/i.test(streamUrl) ? "mp4" : "hls";

const fetchResolverCandidates = async (
  resolver: (typeof VIDNEST_SCRAPE_RESOLVERS)[number],
  mediaPath: string,
  signal?: AbortSignal,
): Promise<VidnestResolverResult> => {
  let response: { status: number; text: string };
  try {
    response = await scrapeFetchText(
      appendVidnestStreamNonce(
        `${VIDNEST_NEW_API_ORIGIN}/${resolver}/${mediaPath}`,
      ),
      {
        Accept: "application/json",
        Referer: VIDNEST_REFERER,
      },
      {
        timeoutMs: SCRAPE_PLAY_PROBE_TIMEOUT_MS,
        retryAttempts: SCRAPE_PLAY_PROBE_RETRY_ATTEMPTS,
        signal,
      },
    );
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    return { candidates: [] };
  }

  if (response.status !== 200) {
    return { status: response.status, candidates: [] };
  }

  const payload = await parseVidnestApiBody(response.text);
  if (!payload) {
    return { status: response.status, candidates: [] };
  }

  const subtitles = dedupeSubtitles(
    mapVidnestCaptions(extractVidnestCaptions(payload)),
  );
  const streams = extractVidnestStreams(payload);

  const candidates = streams.map((stream, index) => {
    const streamUrl = stream.url;

    const language = stream.language?.trim();
    const type = stream.type?.trim();
    const labelParts = [
      resolver,
      language && language.toLowerCase() !== "auto" ? language : null,
      type && !/\.m3u8/i.test(streamUrl) ? type.toUpperCase() : null,
      streams.length > 1 ? `#${index + 1}` : null,
    ].filter(Boolean);

    return {
      streamUrl,
      referer: refererForVidnestStream(streamUrl, stream.referer),
      label: labelParts.join(" · "),
      language,
      subtitles: subtitles.length > 0 ? subtitles : undefined,
      score: scoreStream(streamUrl, language),
    };
  });
  return { status: response.status, candidates };
};

const readMp4ByteLength = async (
  streamUrl: string,
  signal: AbortSignal,
): Promise<number | null> => {
  try {
    const response = await scrapeFetch(streamUrl, {
      headers: {
        Referer: refererForVidnestStream(streamUrl) || VIDNEST_REFERER,
        Range: "bytes=0-0",
      },
      timeoutMs: SCRAPE_PLAY_PROBE_TIMEOUT_MS,
      retryAttempts: 1,
      signal,
    });
    const length = response.ok
      ? readVidnestContentLength(response.headers)
      : null;
    await cancelResponseBody(response);
    return length;
  } catch {
    return null;
  }
};

const probeVidnestCandidate = async (
  candidate: RankedVidnestCandidate,
  signal: AbortSignal,
): Promise<true | null> => {
  if (vidnestStreamKind(candidate.streamUrl) === "mp4") {
    const bytes = await readMp4ByteLength(candidate.streamUrl, signal);
    if (isUndersizedVidnestMp4(bytes)) return null;
  }

  const ok = await probeScrapePlaybackPath(
    {
      url: candidate.streamUrl,
      referer: candidate.referer,
    },
    vidnestStreamKind(candidate.streamUrl),
    { signal },
  );
  return ok ? true : null;
};

export async function scrapeVidNest(
  input: ScrapeMediaInput,
): Promise<ScrapeResult> {
  const providerId = "vidnest";
  const mediaPath = buildVidnestMediaPath(input);

  if (!mediaPath) {
    return {
      ok: false,
      providerId,
      error: "VidNest requires season and episode for TV",
    };
  }

  try {
    const resolverResults = await Promise.all(
      VIDNEST_SCRAPE_RESOLVERS.map((resolver) =>
        fetchResolverCandidates(resolver, mediaPath, input.signal),
      ),
    );

    const seenUrls = new Set<string>();
    const ranked = resolverResults
      .flatMap((result) => result.candidates)
      .filter((candidate) => {
        if (seenUrls.has(candidate.streamUrl)) {
          return false;
        }
        seenUrls.add(candidate.streamUrl);
        return true;
      })
      .filter(
        (candidate) =>
          !isVidnestClientOnlyCdn(candidate.streamUrl) ||
          isFreshVidnestSignedUrl(candidate.streamUrl),
      )
      .sort((left, right) => right.score - left.score);

    const englishRanked = ranked.filter(
      (candidate) => spokenLanguageCode(candidate.language) === "en",
    );
    const ordered =
      englishRanked.length > 0
        ? [
            ...englishRanked,
            ...ranked.filter(
              (candidate) => spokenLanguageCode(candidate.language) !== "en",
            ),
          ]
        : ranked;
    const serverCandidates = ordered.filter(
      (candidate) => !isVidnestClientOnlyCdn(candidate.streamUrl),
    );
    const englishSlots = Math.min(
      serverCandidates.filter(
        (candidate) => spokenLanguageCode(candidate.language) === "en",
      ).length,
      VIDNEST_PLAYABLE_CANDIDATE_LIMIT,
    );
    const signedEnglish = ordered.find(
      (candidate) =>
        spokenLanguageCode(candidate.language) === "en" &&
        isVidnestClientOnlyCdn(candidate.streamUrl) &&
        isFreshVidnestSignedUrl(candidate.streamUrl),
    );
    const probeLimited = (candidates: RankedVidnestCandidate[]) =>
      firstOkInBatches(
        candidates,
        probeVidnestCandidate,
        VIDNEST_PLAYABLE_CANDIDATE_BATCH,
        { signal: input.signal },
      );
    // Finish English before other files. firstOkInBatches keeps the first
    // success, so a faster Hindi probe in the same batch would win.
    let winner =
      englishSlots > 0
        ? await probeLimited(serverCandidates.slice(0, englishSlots))
        : null;
    if (!winner && !signedEnglish) {
      const fallbackSlots = VIDNEST_PLAYABLE_CANDIDATE_LIMIT - englishSlots;
      if (fallbackSlots > 0) {
        winner = await probeLimited(
          serverCandidates.slice(englishSlots, englishSlots + fallbackSlots),
        );
      }
    }
    const primary =
      winner?.item ??
      (!input.signal?.aborted
        ? (signedEnglish ??
          ordered.find(
            (candidate) =>
              isVidnestClientOnlyCdn(candidate.streamUrl) &&
              isFreshVidnestSignedUrl(candidate.streamUrl),
          ))
        : undefined);

    if (!primary) {
      const reachedResolvers = resolverResults
        .map((result) => result.status)
        .filter((status) => status !== undefined && status !== 404);
      const allForbidden =
        reachedResolvers.length > 0 &&
        reachedResolvers.every((status) => status === 403);
      return {
        ok: false,
        providerId,
        error: allForbidden
          ? "VidNest resolver access denied (HTTP 403)"
          : "VidNest returned no playable streams",
      };
    }

    const primaryLang = spokenLanguageCode(primary.language);
    const qualities: ScrapeQuality[] = ranked
      .filter((candidate) => candidate.streamUrl !== primary.streamUrl)
      .filter((candidate) => {
        if (!primaryLang) return true;
        const lang = spokenLanguageCode(candidate.language);
        return !lang || lang === primaryLang;
      })
      .slice(0, VIDNEST_EXTRA_QUALITIES)
      .map((candidate) => ({
        label: candidate.label,
        url: candidate.streamUrl,
        referer: candidate.referer,
        subtitles: candidate.subtitles,
      }));

    const audioVersions = pickSpokenAudioVersions(
      ranked.map((candidate) => ({
        language: candidate.language,
        url: candidate.streamUrl,
        rank: candidate.score,
      })),
      { language: primary.language, url: primary.streamUrl },
    );
    const defaultAudioLang = defaultSpokenAudioLang(
      audioVersions,
      primary.language,
    );

    const result: ScrapeResult = {
      ok: true,
      providerId,
      streamUrl: primary.streamUrl,
      referer: primary.referer,
      subtitles: primary.subtitles,
      qualities: attachSubtitlesToQualities(
        qualities.length > 0 ? qualities : undefined,
        primary.subtitles,
      ),
      ...(audioVersions.length > 0 ? { audioVersions } : {}),
      ...(defaultAudioLang ? { defaultAudioLang } : {}),
    };
    if (winner) result.validated = true;
    return result;
  } catch (error) {
    return {
      ok: false,
      providerId,
      error:
        error instanceof Error
          ? error.message
          : "VidNest scrape failed unexpectedly",
    };
  }
}
