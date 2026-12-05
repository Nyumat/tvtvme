import "server-only";

import { scrapeFetch, scrapeFetchText } from "../fetch";
import {
  flareSolverrAcquireSession,
  flareSolverrGetResult,
  flareSolverrInvalidateSession,
} from "../flaresolverr";
import {
  SCRAPE_PLAY_PROBE_RETRY_ATTEMPTS,
  SCRAPE_PLAY_PROBE_TIMEOUT_MS,
  probeScrapePlaybackPath,
} from "../playback-probe";
import { firstOkInBatches } from "../race-first";
import { pickSpokenAudioVersions, spokenLanguageCode } from "../spoken-audio";
import type { ScrapeMediaInput, ScrapeResult } from "../types";
import {
  MOVIESAPI_ORIGIN,
  MOVIESAPI_REFERER,
  buildMoviesapiShellUrl,
  buildMoviesapiVidoraApiPath,
  buildMoviesapiVidoraApiUrl,
  extractMoviesapiPlayerKeyFromBundle,
  extractMoviesapiSpaBundlePath,
  mapMoviesapiVidoraSubtitles,
  parseMoviesapiVidoraStreams,
  type MoviesapiParsedStream,
  type MoviesapiVidoraPayload,
} from "./moviesapi-shared";

const PLAYER_KEY_TTL_MS = 60 * 60_000;
const FLARESOLVERR_SHELL_TIMEOUT_MS = 60_000;

type CachedPlayerKey = {
  key: string;
  expiresAt: number;
};

let cachedPlayerKey: CachedPlayerKey | null = null;

const moviesapiScrapeHeaders = (playerKey: string): Record<string, string> => ({
  Accept: "application/json",
  Referer: MOVIESAPI_REFERER,
  "x-player-key": playerKey,
});

const isUsableMoviesapiShellHtml = (status: number, html: string): boolean =>
  status === 200 &&
  html.length > 500 &&
  extractMoviesapiSpaBundlePath(html) !== null;

const fetchMoviesapiShellHtml = async (
  shellUrl: string,
): Promise<{ status: number; html: string }> => {
  try {
    const direct = await scrapeFetchText(
      shellUrl,
      { Referer: MOVIESAPI_REFERER },
      { timeoutMs: 12_000, retryAttempts: 1 },
    );
    if (isUsableMoviesapiShellHtml(direct.status, direct.text)) {
      return { status: direct.status, html: direct.text };
    }
  } catch {
    void 0;
  }

  const session = await flareSolverrAcquireSession();
  const flared = await flareSolverrGetResult(
    shellUrl,
    FLARESOLVERR_SHELL_TIMEOUT_MS,
    session ?? undefined,
  );

  if (flared.ok && isUsableMoviesapiShellHtml(flared.status, flared.body)) {
    return { status: flared.status, html: flared.body };
  }

  if (!flared.ok && flared.reason === "challenge_failed") {
    await flareSolverrInvalidateSession();
  }

  return {
    status: flared.ok ? flared.status : 0,
    html: flared.ok ? flared.body : "",
  };
};

const resolveMoviesapiPlayerKey = async (
  input: ScrapeMediaInput,
): Promise<string> => {
  const now = Date.now();
  if (cachedPlayerKey && cachedPlayerKey.expiresAt > now) {
    return cachedPlayerKey.key;
  }

  const shellUrl = buildMoviesapiShellUrl(input);
  const shell = await fetchMoviesapiShellHtml(shellUrl);
  const bundlePath = extractMoviesapiSpaBundlePath(shell.html);
  if (!bundlePath) {
    throw new Error("MoviesAPI SPA bundle URL not found in shell HTML");
  }

  const bundleUrl = `${MOVIESAPI_ORIGIN}${bundlePath}`;
  const bundle = await scrapeFetchText(
    bundleUrl,
    { Referer: MOVIESAPI_REFERER },
    {
      timeoutMs: SCRAPE_PLAY_PROBE_TIMEOUT_MS,
      retryAttempts: SCRAPE_PLAY_PROBE_RETRY_ATTEMPTS,
    },
  );

  if (bundle.status !== 200) {
    throw new Error(`MoviesAPI SPA bundle failed (${bundle.status})`);
  }

  const key = extractMoviesapiPlayerKeyFromBundle(bundle.text);
  if (!key) {
    throw new Error("MoviesAPI x-player-key not found in SPA bundle");
  }

  cachedPlayerKey = { key, expiresAt: now + PLAYER_KEY_TTL_MS };
  return key;
};

export async function scrapeMoviesapi(
  input: ScrapeMediaInput,
): Promise<ScrapeResult> {
  const providerId = "moviesapi";

  const apiPath = buildMoviesapiVidoraApiPath(input);
  if (!apiPath) {
    return {
      ok: false,
      providerId,
      error: "MoviesAPI requires season and episode for TV",
    };
  }

  try {
    const playerKey = await resolveMoviesapiPlayerKey(input);
    const response = await scrapeFetch(buildMoviesapiVidoraApiUrl(apiPath), {
      headers: moviesapiScrapeHeaders(playerKey),
      timeoutMs: SCRAPE_PLAY_PROBE_TIMEOUT_MS,
      retryAttempts: SCRAPE_PLAY_PROBE_RETRY_ATTEMPTS,
      signal: input.signal,
    });

    let payload: MoviesapiVidoraPayload;
    try {
      payload = (await response.json()) as MoviesapiVidoraPayload;
    } catch {
      if (!response.ok) {
        return {
          ok: false,
          providerId,
          error: `MoviesAPI Vidora API failed (${response.status})`,
        };
      }
      return {
        ok: false,
        providerId,
        error: "MoviesAPI Vidora API returned invalid JSON",
      };
    }

    if (!response.ok) {
      const detail = payload.message?.trim();
      return {
        ok: false,
        providerId,
        error: detail || `MoviesAPI Vidora API failed (${response.status})`,
      };
    }

    const streams = parseMoviesapiVidoraStreams(payload);
    if (streams.length === 0) {
      const detail =
        payload.result === false && payload.message?.trim()
          ? payload.message.trim()
          : "MoviesAPI returned no playable streams";
      return {
        ok: false,
        providerId,
        error: detail,
      };
    }

    const subtitles = mapMoviesapiVidoraSubtitles(payload);
    const probeStream = (stream: MoviesapiParsedStream, signal: AbortSignal) =>
      probeScrapePlaybackPath(
        { url: stream.url, referer: MOVIESAPI_REFERER },
        stream.kind,
        { signal },
      ).then((ok) => (ok ? stream : null));
    const english = streams.filter((stream) => stream.language === "en");
    const others = streams.filter((stream) => stream.language !== "en");
    // English finishes before Hindi or an unlabeled file is allowed to win.
    const winner =
      english.length > 0 && others.length > 0
        ? ((await firstOkInBatches(english, probeStream, 2, {
            signal: input.signal,
          })) ??
          (await firstOkInBatches(others, probeStream, 2, {
            signal: input.signal,
          })))
        : await firstOkInBatches(streams, probeStream, 2, {
            signal: input.signal,
          });

    const primary = winner?.value;
    if (!primary) {
      return {
        ok: false,
        providerId,
        error: "MoviesAPI streams failed playback probe",
      };
    }
    const primaryLang = spokenLanguageCode(primary.language);
    const qualities = streams
      .filter((stream) => stream.url !== primary.url)
      .filter((stream) => {
        if (!primaryLang) return true;
        return spokenLanguageCode(stream.language) === primaryLang;
      })
      .slice(0, 3)
      .map((stream) => ({
        label: stream.label,
        url: stream.url,
        referer: MOVIESAPI_REFERER,
      }));
    const audioVersions = pickSpokenAudioVersions(
      streams.map((stream) => ({
        language: stream.language,
        url: stream.url,
        rank: stream.kind === "hls" ? 2 : 1,
      })),
      { language: primary.language, url: primary.url },
    );
    const defaultAudioLang =
      primaryLang === "en"
        ? "en"
        : audioVersions.some((version) => version.lang === "en")
          ? (primaryLang ?? undefined)
          : undefined;

    return {
      ok: true,
      providerId,
      streamUrl: primary.url,
      referer: MOVIESAPI_REFERER,
      validated: true,
      ...(subtitles ? { subtitles } : {}),
      ...(audioVersions.length > 0 ? { audioVersions } : {}),
      ...(defaultAudioLang ? { defaultAudioLang } : {}),
      ...(qualities.length > 0 ? { qualities } : {}),
    };
  } catch (error) {
    return {
      ok: false,
      providerId,
      error: error instanceof Error ? error.message : "MoviesAPI scrape failed",
    };
  }
}
