import { isHlsTilesPlaylistUrl } from "../hls-tiles";
import { scrapeCatalogTitle } from "../catalog-title";
import { cancelResponseBody, scrapeFetch } from "../fetch";
import {
  flareSolverrAcquireSession,
  flareSolverrGetResult,
  flareSolverrInvalidateSession,
} from "../flaresolverr";
import { resolveHlsPlaylistUrl } from "../hls-url";
import { isHlsSourceUrl, unwrapProxyUrl } from "../source-resolve";
import type {
  ScrapeMediaInput,
  ScrapeQuality,
  ScrapeResult,
  ScrapeSubtitle,
} from "../types";
import { raceFirstOk } from "../race-first";
import { scrapeNow } from "../stage-timing";
import {
  hlsSpokenAudioLanguages,
  pickSpokenAudioVersions,
  spokenLanguageCode,
} from "../spoken-audio";

const BINGR_ORIGIN = "https://bingr.one";

/** Cap each Bingr `/stream` server so a dead scraper cannot eat the 120s budget. */
export const BINGR_SERVER_TIMEOUT_MS = 12_000;
/** Cap HLS master probes so a stalled CDN cannot block the next source/server. */
export const BINGR_HLS_PROBE_TIMEOUT_MS = 8_000;
const BINGR_FLARESOLVERR_TIMEOUT_MS = 20_000;
const BINGR_MIN_RACE_HEIGHT = 720;

/**
 * Active Bingr scrapers (order matters):
 * - s3 Edmunds → HLS
 * - s2 Mann → HLS + proxied MP4
 * - s1 Miller → proxied MP4
 */
export const BINGR_SERVERS = ["s3", "s2", "s1"] as const;

export type BingrServer = (typeof BINGR_SERVERS)[number];

type BingrSource = {
  url?: string;
  type?: string;
  quality?: string;
  label?: string;
  headers?: {
    Referer?: string;
    Origin?: string;
  };
};

type BingrStreamResponse = {
  scraperName?: string;
  sources?: BingrSource[];
  subtitles?: Array<{
    lang?: string;
    label?: string;
    url?: string;
  }>;
};

type BingrDetails = {
  title?: string;
  year?: string | number;
  imdb_id?: string;
};

export type BingrStreamBody = {
  srv: BingrServer;
  t: ScrapeMediaInput["mediaType"];
  id: string;
  query: Record<string, string | number>;
};

const bingrHeaders = {
  Accept: "application/json",
  Origin: BINGR_ORIGIN,
  Referer: `${BINGR_ORIGIN}/`,
} as const;

const encodeLooseUrl = (url: string): string => {
  try {
    const parsed = new URL(url.replace(/ /g, "%20"));
    return parsed.toString();
  } catch {
    return url.replace(/ /g, "%20");
  }
};

/** @deprecated Use unwrapProxyUrl from source-resolve */
export const unwrapBingrProxyUrl = unwrapProxyUrl;

const mergeAbortSignals = (
  primary: AbortSignal,
  secondary: AbortSignal,
): AbortSignal => {
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([primary, secondary]);
  }

  const merged = new AbortController();
  const abort = () => merged.abort();
  if (primary.aborted || secondary.aborted) {
    merged.abort();
    return merged.signal;
  }
  primary.addEventListener("abort", abort, { once: true });
  secondary.addEventListener("abort", abort, { once: true });
  return merged.signal;
};

export const raceWithTimeout = async <T>(
  work: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  onTimeout: T,
  options?: { signal?: AbortSignal },
): Promise<{ value: T; timedOut: boolean }> => {
  let winner: "work" | "timeout" | undefined;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const cancelController = new AbortController();
  const cancelSignal = options?.signal
    ? mergeAbortSignals(cancelController.signal, options.signal)
    : cancelController.signal;

  const timeoutPromise = new Promise<T>((resolve) => {
    timeoutId = setTimeout(() => {
      winner ??= "timeout";
      if (!cancelController.signal.aborted) {
        cancelController.abort();
      }
      resolve(onTimeout);
    }, timeoutMs);
  });

  try {
    const value = await Promise.race([
      work(cancelSignal).then((result) => {
        winner ??= "work";
        return result;
      }),
      timeoutPromise,
    ]);
    return { value, timedOut: winner === "timeout" };
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
};

export const buildBingrStreamBody = (
  input: ScrapeMediaInput,
  server: BingrServer,
  details: BingrDetails | null,
): BingrStreamBody => {
  const query: Record<string, string | number> = {};
  if (details?.title) {
    query.title = scrapeCatalogTitle(details.title, details.year);
  }
  if (details?.year != null && String(details.year).length > 0) {
    query.year = String(details.year);
  }
  if (details?.imdb_id) {
    query.imdb_id = details.imdb_id;
  }

  switch (input.mediaType) {
    case "movie":
      break;
    case "tv":
      query.season = input.seasonNumber ?? 1;
      query.episode = input.episodeNumber ?? 1;
      break;
    default: {
      const _exhaustive: never = input.mediaType;
      throw new Error(`Unhandled Bingr media type ${_exhaustive}`);
    }
  }

  return {
    srv: server,
    t: input.mediaType,
    id: String(input.tmdbId),
    query,
  };
};

const bingrLabelHeight = (label: string): number => {
  const heightMatch = label.match(/(\d{3,4})/);
  return heightMatch?.[1] ? Number(heightMatch[1]) : 0;
};

export const parseBingrAbrQualities = (
  masterUrl: string,
  body: string,
  referer: string,
): ScrapeQuality[] => {
  if (!body.includes("#EXT-X-STREAM-INF")) {
    return [];
  }

  const lines = body.split(/\r?\n/).map((line) => line.trim());
  const qualities: ScrapeQuality[] = [];

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    if (!line.startsWith("#EXT-X-STREAM-INF")) {
      continue;
    }

    const uri = lines[index + 1];
    if (!uri || uri.startsWith("#")) {
      continue;
    }

    const resolved = resolveHlsPlaylistUrl(uri, masterUrl);
    if (
      !resolved ||
      isHlsTilesPlaylistUrl(resolved) ||
      isHlsTilesPlaylistUrl(uri)
    ) {
      continue;
    }

    const heightMatch = line.match(/RESOLUTION=\d+x(\d+)/i);
    const bandwidthMatch = line.match(/BANDWIDTH=(\d+)/i);
    const height = heightMatch?.[1];
    const bandwidth = bandwidthMatch ? Number(bandwidthMatch[1]) : undefined;
    qualities.push({
      label: height ? `${height}p` : `Source ${qualities.length + 1}`,
      url: resolved,
      referer,
      ...(bandwidth !== undefined && Number.isFinite(bandwidth)
        ? { bandwidth }
        : {}),
    });
  }

  qualities.sort((left, right) => {
    const heightDelta =
      bingrLabelHeight(right.label) - bingrLabelHeight(left.label);
    if (heightDelta !== 0) return heightDelta;
    return (right.bandwidth ?? 0) - (left.bandwidth ?? 0);
  });

  return qualities;
};

/** Tallest real rung, then bandwidth. Tiles playlists are not video. */
export const pickBingrProbeQuality = (
  qualities: readonly ScrapeQuality[],
): ScrapeQuality | undefined => {
  let best: ScrapeQuality | undefined;
  let bestHeight = -1;
  let bestBandwidth = -1;

  for (const quality of qualities) {
    if (isHlsTilesPlaylistUrl(quality.url)) continue;
    const height = bingrLabelHeight(quality.label);
    const bandwidth = quality.bandwidth ?? 0;
    if (
      !best ||
      height > bestHeight ||
      (height === bestHeight && bandwidth > bestBandwidth)
    ) {
      best = quality;
      bestHeight = height;
      bestBandwidth = bandwidth;
    }
  }

  return best;
};

const bingrMasterUsesAudioGroup = (body: string): boolean =>
  /#EXT-X-MEDIA:[^\n]*\bTYPE=AUDIO\b/i.test(body) ||
  /#EXT-X-STREAM-INF:[^\n]*\bAUDIO=/i.test(body);

const headersFromProxyQuery = (
  url: string,
): { Referer?: string; Origin?: string } | undefined => {
  try {
    const parsed = new URL(url);
    const raw = parsed.searchParams.get("headers");
    if (!raw) {
      return undefined;
    }
    const parsedHeaders = JSON.parse(raw) as {
      Referer?: string;
      Origin?: string;
      referer?: string;
      origin?: string;
    };
    return {
      Referer: parsedHeaders.Referer ?? parsedHeaders.referer,
      Origin: parsedHeaders.Origin ?? parsedHeaders.origin,
    };
  } catch {
    return undefined;
  }
};

const resolvePlayable = (
  source: BingrSource,
): { streamUrl: string; referer: string; hls: boolean } | null => {
  const rawUrl = source.url;
  if (!rawUrl) {
    return null;
  }

  const proxyHeaders = headersFromProxyQuery(rawUrl);
  let hostIsWorker = false;
  try {
    hostIsWorker = /\.workers\.dev$/i.test(new URL(rawUrl).hostname);
  } catch {
    hostIsWorker = false;
  }
  // The signed bridge carries Policy and Signature. Unwrapping 403s the CDN.
  const unwrapped = hostIsWorker ? rawUrl : unwrapProxyUrl(rawUrl);
  const hls =
    isHlsSourceUrl(source, rawUrl) || isHlsSourceUrl(source, unwrapped);

  if (hostIsWorker) {
    return {
      streamUrl: rawUrl,
      referer:
        source.headers?.Referer ?? proxyHeaders?.Referer ?? `${BINGR_ORIGIN}/`,
      hls,
    };
  }

  const streamUrl = hls ? unwrapped : encodeLooseUrl(unwrapped);
  let referer = source.headers?.Referer ?? proxyHeaders?.Referer ?? undefined;

  if (!referer) {
    try {
      const host = new URL(streamUrl).hostname;
      if (/kkphimplayer/i.test(host)) {
        referer = `https://${host}/`;
      } else if (hls) {
        referer = "https://nextgencloudfabric.com/";
      } else {
        referer = "https://flaxmovies.xyz/";
      }
    } catch {
      referer = `${BINGR_ORIGIN}/`;
    }
  }

  return { streamUrl, referer, hls };
};

const mapSubtitles = (
  rows: BingrStreamResponse["subtitles"],
): ScrapeSubtitle[] | undefined => {
  if (!rows?.length) {
    return undefined;
  }

  const mapped = rows
    .filter((row): row is { url: string; lang?: string; label?: string } =>
      Boolean(row.url),
    )
    .map((row) => ({
      lang: row.lang || row.label || "und",
      url: row.url,
      format: "vtt" as const,
    }));

  return mapped.length > 0 ? mapped : undefined;
};

const probeHlsMaster = async (
  streamUrl: string,
  referer: string,
  signal?: AbortSignal,
): Promise<{ body: string; qualities: ScrapeQuality[] } | null> => {
  try {
    const response = await scrapeFetch(streamUrl, {
      headers: { Referer: referer },
      timeoutMs: BINGR_HLS_PROBE_TIMEOUT_MS,
      retryAttempts: 1,
      signal,
    });
    if (!response.ok) {
      await cancelResponseBody(response);
      return null;
    }

    const body = await response.text();
    if (!body.includes("#EXTM3U")) {
      return null;
    }

    return {
      body,
      qualities: parseBingrAbrQualities(streamUrl, body, referer),
    };
  } catch {
    return null;
  }
};

const probeMp4 = async (
  streamUrl: string,
  referer: string,
  signal?: AbortSignal,
): Promise<boolean> => {
  try {
    const response = await scrapeFetch(streamUrl, {
      method: "GET",
      headers: {
        Referer: referer,
        Range: "bytes=0-511",
      },
      timeoutMs: BINGR_HLS_PROBE_TIMEOUT_MS,
      retryAttempts: 1,
      signal,
    });
    const ok = response.ok || response.status === 206;
    await cancelResponseBody(response);
    return ok;
  } catch {
    return false;
  }
};

type BingrSuccess = Extract<ScrapeResult, { ok: true }>;

/** servers raced together; any remaining servers are tried in order afterwards. */
export const BINGR_RACED_SERVER_COUNT = 2;

const validateBingrSource = async (
  source: BingrSource,
  subtitles: ScrapeSubtitle[] | undefined,
  signal: AbortSignal,
): Promise<BingrSuccess | null> => {
  const resolved = resolvePlayable(source);
  if (!resolved) {
    return null;
  }

  const { streamUrl, referer, hls } = resolved;

  if (hls) {
    const master = await raceWithTimeout(
      (probeSignal) => probeHlsMaster(streamUrl, referer, probeSignal),
      BINGR_HLS_PROBE_TIMEOUT_MS + 500,
      null,
      { signal },
    );
    if (master.timedOut || !master.value) {
      return null;
    }

    // Full scrapeProvider validation hangs on some Bingr CDNs (30s × retries).
    // Probe the tallest rendition with the same cap, then skip the outer gate.
    const rendition = pickBingrProbeQuality(master.value.qualities);
    if (rendition) {
      const child = await raceWithTimeout(
        (probeSignal) => probeHlsMaster(rendition.url, referer, probeSignal),
        BINGR_HLS_PROBE_TIMEOUT_MS + 500,
        null,
        { signal },
      );
      if (child.timedOut || !child.value) {
        return null;
      }
    }

    const separateAudio = bingrMasterUsesAudioGroup(master.value.body);
    const height = rendition ? bingrLabelHeight(rendition.label) : 0;
    const audioLanguages = hlsSpokenAudioLanguages(master.value.body);
    return {
      ok: true,
      providerId: "bingr",
      validated: true,
      streamUrl: separateAudio || !rendition ? streamUrl : rendition.url,
      referer,
      subtitles,
      ...(audioLanguages.length ? { audioLanguages } : {}),
      ...(height > 0 ? { maxVideoHeight: height } : {}),
    };
  }

  const mp4 = await raceWithTimeout(
    (probeSignal) => probeMp4(streamUrl, referer, probeSignal),
    BINGR_HLS_PROBE_TIMEOUT_MS + 500,
    false,
    { signal },
  );
  if (mp4.timedOut || !mp4.value) {
    return null;
  }

  return {
    ok: true,
    providerId: "bingr",
    validated: true,
    streamUrl,
    referer,
    subtitles,
  };
};

export const resolveFirstBingrServer = async (
  servers: readonly BingrServer[],
  resolveServer: (
    server: BingrServer,
    signal: AbortSignal,
  ) => Promise<BingrSuccess | null>,
  parentSignal?: AbortSignal,
): Promise<BingrSuccess | null> => {
  const raced = await raceFirstOk(
    servers.slice(0, BINGR_RACED_SERVER_COUNT),
    resolveServer,
    { signal: parentSignal },
  );
  if (raced) {
    return raced.value;
  }

  const signal = parentSignal ?? new AbortController().signal;
  for (const server of servers.slice(BINGR_RACED_SERVER_COUNT)) {
    if (signal.aborted) {
      return null;
    }
    const success = await resolveServer(server, signal);
    if (success) {
      return success;
    }
  }

  return null;
};

/** Key from the public watch player. The page embeds `v1.` + nonce || ciphertext. */
const BINGR_SEALED_KEY = "vY7#qL2!mZ9@wK4$";

export type BingrSealedStream = {
  url?: string;
  type?: string;
  quality?: string;
  language?: string;
  label?: string;
  subtitles?: BingrStreamResponse["subtitles"];
};

/** "Indonesian sub" encodes have the words painted into the picture. */
const BINGR_BURNED_SUBTITLE = /\bsub(?:bed|titles?)?\b/i;

export const bingrStreamHasBurnedSubtitles = (
  stream: Pick<BingrSealedStream, "language" | "label">,
): boolean =>
  [stream.language, stream.label].some((value) =>
    BINGR_BURNED_SUBTITLE.test(value ?? ""),
  );

export type BingrSealedSources = {
  provider?: { id?: string; label?: string };
  servers?: Array<{ id?: string; label?: string }>;
  streams?: BingrSealedStream[];
};

export const buildBingrWatchUrl = (input: ScrapeMediaInput): string | null => {
  if (input.mediaType === "movie") {
    return `${BINGR_ORIGIN}/watch/movie/${input.tmdbId}`;
  }
  const season = input.seasonNumber;
  const episode = input.episodeNumber;
  if (season === undefined || episode === undefined) {
    return null;
  }
  return `${BINGR_ORIGIN}/watch/tv/${input.tmdbId}/${season}/${episode}`;
};

export const extractBingrSealedPayload = (html: string): string | null =>
  html.match(/v1\.[A-Za-z0-9_-]{20,}/)?.[0] ?? null;

const decodeBingrBase64Url = (value: string): Uint8Array => {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padding = "=".repeat((4 - (normalized.length % 4)) % 4);
  return Uint8Array.from(Buffer.from(`${normalized}${padding}`, "base64"));
};

/** Same XOR keystream the watch player uses before JSON.parse. */
export const applyBingrSealedKeystream = (
  body: Uint8Array,
  nonce: Uint8Array,
): void => {
  const words: number[] = [];
  for (let word = 0; word < 4; word++) {
    let state = (0x811c9dc5 ^ Math.imul(0x9e3779b9, word)) >>> 0;
    for (let index = 0; index < BINGR_SEALED_KEY.length; index++) {
      state =
        Math.imul(state ^ BINGR_SEALED_KEY.charCodeAt(index), 0x1000193) >>> 0;
    }
    for (let index = 0; index < nonce.length; index++) {
      state = Math.imul(state ^ (nonce[index] ?? 0), 0x1000193) >>> 0;
    }
    words.push(state);
  }

  let n = words[0] ?? 0;
  let l = words[1] ?? 0;
  let a = words[2] ?? 0;
  let s = words[3] ?? 0;
  let keystream = 0;
  for (let index = 0; index < body.length; index++) {
    if ((index & 3) === 0) {
      a >>>= 0;
      s >>>= 0;
      let mixed = ((n >>>= 0) + (l >>>= 0)) | 0;
      n = (l ^ (l >>> 9)) | 0;
      l = (a + (a << 3)) | 0;
      s = (s + 1) | 0;
      mixed = (mixed + s) | 0;
      a = (((a << 21) | (a >>> 11)) + mixed) | 0;
      keystream = mixed >>> 0;
    }
    body[index] =
      (body[index] ?? 0) ^ ((keystream >>> ((index & 3) * 8)) & 255);
  }
};

export const decryptBingrSealedPayload = (
  payload: string,
): BingrSealedSources | null => {
  if (!payload.startsWith("v1.")) {
    return null;
  }
  try {
    const raw = decodeBingrBase64Url(payload.slice(3));
    if (raw.length <= 12) {
      return null;
    }
    const nonce = raw.slice(0, 12);
    const body = raw.slice(12);
    applyBingrSealedKeystream(body, nonce);
    const parsed = JSON.parse(new TextDecoder().decode(body)) as unknown;
    if (!parsed || typeof parsed !== "object") {
      return null;
    }
    return parsed as BingrSealedSources;
  } catch {
    return null;
  }
};

const bingrNumericHeight = (value: string | undefined): number | null => {
  const heightMatch = `${value ?? ""}`.match(/(\d{3,4})/);
  if (!heightMatch?.[1]) return null;
  const height = Number(heightMatch[1]);
  if (!Number.isSafeInteger(height) || height < 144 || height > 4320) {
    return null;
  }
  return height;
};

const bingrAudioSource = (
  stream: BingrSealedStream,
  originalLang: string | null,
) => {
  const label = stream.language || stream.label || "";
  const original = [stream.language, stream.label].some((value) =>
    /^original(?:\s+audio)?$/i.test(value?.trim() ?? ""),
  );
  return {
    original,
    language: original
      ? originalLang
      : bingrStreamHasBurnedSubtitles(stream)
        ? null
        : spokenLanguageCode(label),
    url: stream.url ?? "",
    rank: bingrNumericHeight(stream.quality) ?? 0,
  };
};

const fetchBingrWatchHtmlDirect = async (
  watchUrl: string,
  signal?: AbortSignal,
): Promise<string | null> => {
  try {
    const response = await scrapeFetch(watchUrl, {
      headers: {
        ...bingrHeaders,
        Accept: "text/html",
      },
      timeoutMs: BINGR_SERVER_TIMEOUT_MS,
      retryAttempts: 1,
      signal,
    });
    if (!response.ok) {
      await cancelResponseBody(response);
      return null;
    }
    return await response.text();
  } catch (error) {
    if (signal?.aborted) throw error;
    return null;
  }
};

/** Cloudflare challenges bingr.one from VPN egress; FlareSolverr clears it. */
const fetchBingrSealedPayload = async (
  watchUrl: string,
  signal?: AbortSignal,
): Promise<string | null> => {
  const direct = await fetchBingrWatchHtmlDirect(watchUrl, signal);
  const directSealed = direct ? extractBingrSealedPayload(direct) : null;
  if (directSealed || signal?.aborted) {
    return directSealed;
  }

  const session = await flareSolverrAcquireSession();
  const flared = await flareSolverrGetResult(
    watchUrl,
    BINGR_FLARESOLVERR_TIMEOUT_MS,
    session ?? undefined,
  );
  if (!flared.ok) {
    if (flared.reason === "challenge_failed") {
      await flareSolverrInvalidateSession();
    }
    return null;
  }
  return extractBingrSealedPayload(flared.body);
};

const resolveBingrWatchPage = async (
  input: ScrapeMediaInput,
): Promise<BingrSuccess | null> => {
  const watchUrl = buildBingrWatchUrl(input);
  if (!watchUrl) {
    return null;
  }

  const sealed = await fetchBingrSealedPayload(watchUrl, input.signal);
  const decoded = sealed ? decryptBingrSealedPayload(sealed) : null;
  const originalLang = spokenLanguageCode(input.originalAudioLang);
  const preferredLang =
    spokenLanguageCode(input.preferredAudioLang) ?? originalLang;
  const streams = (decoded?.streams ?? [])
    .filter(
      (stream) =>
        typeof stream.url === "string" &&
        stream.url.length > 0 &&
        !bingrStreamHasBurnedSubtitles(stream),
    )
    .map((stream) => ({
      stream,
      audio: bingrAudioSource(stream, originalLang),
    }));
  if (streams.length === 0) {
    return null;
  }

  const signal = input.signal ?? new AbortController().signal;
  const best = await selectBingrStream(streams, preferredLang, signal);
  if (!best) return null;

  const { candidate, result, failed } = best;
  const { audio } = candidate;
  const language = result.audioLanguages?.includes("en")
    ? "en"
    : result.audioLanguages?.length === 1
      ? result.audioLanguages[0]
      : audio.language;
  const selected = { ...audio, language, url: result.streamUrl };
  const audioVersions = pickSpokenAudioVersions(
    streams
      .filter((entry) => !failed.has(entry))
      .map((entry) => (entry === candidate ? selected : entry.audio)),
    selected,
  );
  const defaultAudioLang =
    language ?? (audio.original ? "original" : undefined);
  return {
    ...result,
    ...(audioVersions.length > 0 ? { audioVersions } : {}),
    ...(defaultAudioLang ? { defaultAudioLang } : {}),
  };
};

type BingrCandidate = {
  stream: BingrSealedStream;
  audio: ReturnType<typeof bingrAudioSource>;
};

const selectBingrStream = async (
  streams: BingrCandidate[],
  preferredLang: string | null,
  signal: AbortSignal,
) => {
  // Spoken English starts when that file exists. Hindi, original, and unlabeled stay later.
  const priority = ({ audio }: BingrCandidate) => {
    if (audio.language === "en") return 0;
    if (preferredLang && audio.language === preferredLang) return 1;
    if (audio.original) return 2;
    return 3;
  };
  const score = (value: BingrSuccess) =>
    Number(Boolean(value.audioLanguages?.includes("en"))) * 100_000 +
    Number(
      Boolean(preferredLang && value.audioLanguages?.includes(preferredLang)),
    ) *
      10_000 +
    (value.maxVideoHeight ?? 0);
  const failed = new Set<BingrCandidate>();
  let shortFallback:
    | { candidate: BingrCandidate; result: BingrSuccess }
    | undefined;
  for (const tier of [0, 1, 2, 3]) {
    const candidates = streams.filter(
      (candidate) => priority(candidate) === tier,
    );
    let best: { candidate: BingrCandidate; result: BingrSuccess } | undefined;
    for (let offset = 0; offset < candidates.length; offset += 3) {
      if (signal.aborted) return null;
      const batch = await Promise.all(
        candidates.slice(offset, offset + 3).map(async (candidate) => ({
          candidate,
          result: await validateBingrSource(
            { ...candidate.stream, headers: { Referer: `${BINGR_ORIGIN}/` } },
            mapSubtitles(candidate.stream.subtitles),
            signal,
          ),
        })),
      );
      for (const { candidate, result } of batch) {
        if (!result) {
          failed.add(candidate);
          continue;
        }
        if (!best || score(result) > score(best.result))
          best = { candidate, result };
      }
    }
    if (signal.aborted) return null;
    if (!best) continue;
    // the race drops anything under 720p, so a short English file only wins
    // when no later tier has a 720p+ encode.
    const height = best.result.maxVideoHeight ?? 0;
    if (height === 0 || height >= BINGR_MIN_RACE_HEIGHT) {
      return { ...best, failed };
    }
    shortFallback ??= best;
  }
  return shortFallback ? { ...shortFallback, failed } : null;
};

export async function scrapeBingr(
  input: ScrapeMediaInput,
): Promise<ScrapeResult> {
  const providerId = "bingr" as const;

  try {
    const serversStartedAt = scrapeNow();
    const success = await resolveBingrWatchPage(input);
    input.timing?.since("servers", serversStartedAt);

    if (success) {
      return success;
    }

    return {
      ok: false,
      providerId,
      error: "Bingr returned no playable sources",
    };
  } catch (error) {
    return {
      ok: false,
      providerId,
      error: error instanceof Error ? error.message : "Bingr scrape failed",
    };
  }
}
