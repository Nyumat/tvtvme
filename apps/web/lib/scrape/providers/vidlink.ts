import "server-only";

import { scrapeFetch } from "../fetch";
import {
  SCRAPE_PLAY_PROBE_RETRY_ATTEMPTS,
  SCRAPE_PLAY_PROBE_TIMEOUT_MS,
  probeScrapePlaybackPath,
} from "../playback-probe";
import { firstOkInBatches } from "../race-first";
import type { ScrapeMediaInput, ScrapeResult } from "../types";
import {
  extractEncDecPlayableStreams,
  isHardBrowserCodec,
  mapEncDecQualities,
  mapEncDecSubtitles,
} from "../enc-dec/stream-extract";
import {
  isFreshVidnestSignedUrl,
  isVidnestClientOnlyCdn,
} from "../vidnest-shared";
import { encryptVidlinkMediaId } from "../vidlink-cipher";

const VIDLINK_ORIGIN = "https://vidlink.pro";

export const buildVidlinkApiUrl = (
  input: ScrapeMediaInput,
  encryptedTmdbId: string,
): string => {
  if (input.mediaType === "movie") {
    return `${VIDLINK_ORIGIN}/api/b/movie/${encryptedTmdbId}`;
  }

  const season = input.seasonNumber ?? 1;
  const episode = input.episodeNumber ?? 1;
  return `${VIDLINK_ORIGIN}/api/b/tv/${encryptedTmdbId}/${season}/${episode}`;
};

export const vidlinkScrapeHeaders = (): Record<string, string> => ({
  Accept: "application/json",
  Origin: VIDLINK_ORIGIN,
  Referer: `${VIDLINK_ORIGIN}/`,
});

export const encryptVidlinkTmdbId = (tmdbId: number): string =>
  encryptVidlinkMediaId(tmdbId);

/** Drop HEVC/AV1 progressive files Chrome cannot paint. */
export const browserPlayableVidlinkStreams = <
  T extends { codec?: string; type?: string; label: string; url: string },
>(
  streams: readonly T[],
): T[] => streams.filter((stream) => !isHardBrowserCodec(stream));

export async function scrapeVidlink(
  input: ScrapeMediaInput,
): Promise<ScrapeResult> {
  const providerId = "vidlink" as const;

  try {
    const encrypted = encryptVidlinkTmdbId(input.tmdbId);
    const apiUrl = `${buildVidlinkApiUrl(input, encrypted)}?multiLang=1`;
    const response = await scrapeFetch(apiUrl, {
      headers: vidlinkScrapeHeaders(),
      timeoutMs: SCRAPE_PLAY_PROBE_TIMEOUT_MS,
      retryAttempts: SCRAPE_PLAY_PROBE_RETRY_ATTEMPTS,
      signal: input.signal,
    });

    if (!response.ok) {
      return {
        ok: false,
        providerId,
        error: `VidLink API failed (${response.status})`,
      };
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return {
        ok: false,
        providerId,
        error: "VidLink API returned invalid JSON",
      };
    }

    const referer = vidlinkScrapeHeaders().Referer ?? `${VIDLINK_ORIGIN}/`;
    const extracted = extractEncDecPlayableStreams(payload, referer);
    const streams = browserPlayableVidlinkStreams(extracted);
    if (streams.length === 0) {
      return {
        ok: false,
        providerId,
        error:
          extracted.length > 0
            ? "VidLink streams are not decodable in this browser"
            : "VidLink returned no playable streams",
      };
    }

    const clientOnly = streams.find(
      (stream) =>
        isVidnestClientOnlyCdn(stream.url) &&
        isFreshVidnestSignedUrl(stream.url),
    );
    const winner = await firstOkInBatches(
      streams.filter((stream) => !isVidnestClientOnlyCdn(stream.url)),
      async (stream, signal) => {
        const kind = /\.mp4(?:[?#]|$)/i.test(stream.url) ? "mp4" : "hls";
        const streamReferer = stream.referer ?? referer;
        const ok = await probeScrapePlaybackPath(
          { url: stream.url, referer: streamReferer },
          kind,
          { signal },
        );
        if (!ok) {
          return null;
        }
        return { ...stream, referer: streamReferer };
      },
      3,
      { signal: input.signal },
    );

    const selected =
      winner?.value ?? (!input.signal?.aborted ? clientOnly : undefined);
    if (!selected) {
      return {
        ok: false,
        providerId,
        error: "VidLink streams failed playback probe",
      };
    }

    const streamUrl = selected.url;
    const streamReferer = selected.referer ?? referer;
    const subtitles = mapEncDecSubtitles(payload, streamReferer);
    const qualities = mapEncDecQualities(streams, streamUrl, streamReferer);

    const result: ScrapeResult = {
      ok: true,
      providerId,
      streamUrl,
      referer: streamReferer,
      ...(subtitles ? { subtitles } : {}),
      ...(qualities ? { qualities } : {}),
    };
    if (winner) result.validated = true;
    return result;
  } catch (error) {
    return {
      ok: false,
      providerId,
      error: error instanceof Error ? error.message : "VidLink scrape failed",
    };
  }
}
