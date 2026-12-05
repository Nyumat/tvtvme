import { spokenLanguageCode } from "../spoken-audio";
import type { ScrapeMediaInput, ScrapeSubtitle } from "../types";

export const MOVIESAPI_ORIGIN = "https://moviesapi.to";
export const MOVIESAPI_REFERER = `${MOVIESAPI_ORIGIN}/`;
export const MOVIESAPI_VIDORA_API_PREFIX = `${MOVIESAPI_ORIGIN}/api/vidora/v1`;

/** CDN suffixes observed on Vidora stream URLs (workers + vidspark). */
const MOVIESAPI_STREAM_HOST_SUFFIXES = [
  "kurututujohn.workers.dev",
  "vidspark.to",
  "netrocdn.site",
] as const;

const discoveredMoviesapiStreamHosts = new Set<string>();

export const registerMoviesapiStreamHostname = (streamUrl: string): void => {
  try {
    const hostname = new URL(streamUrl).hostname;
    if (hostname) {
      discoveredMoviesapiStreamHosts.add(hostname);
    }
  } catch {
    void 0;
  }
};

export const isMoviesapiCatalogHostname = (hostname: string): boolean =>
  hostname === "moviesapi.to" ||
  hostname === "www.moviesapi.to" ||
  hostname === "w1.moviesapi.to";

export const isMoviesapiStreamHostname = (hostname: string): boolean =>
  discoveredMoviesapiStreamHosts.has(hostname) ||
  MOVIESAPI_STREAM_HOST_SUFFIXES.some(
    (suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`),
  );

export const isMoviesapiEgressHostname = (hostname: string): boolean =>
  isMoviesapiCatalogHostname(hostname) || isMoviesapiStreamHostname(hostname);

const SPA_BUNDLE_PATH_PATTERN =
  /\/assets\/index-[A-Za-z0-9_-]+\.js(?:\?[^"'\s]*)?/;

const PLAYER_KEY_PATTERNS = [
  /\bfz=`([a-f0-9]{64})`/,
  /PLAYER_API_KEY\s*:\s*`([^`]+)`/,
  /moviesapi-player-auth-key[^`]*`([^`]{32,})`/i,
  /"x-player-key"\s*:\s*([a-zA-Z_$][\w$]*)/,
] as const;

export const extractMoviesapiSpaBundlePath = (html: string): string | null => {
  const match = html.match(SPA_BUNDLE_PATH_PATTERN);
  if (!match?.[0]) {
    return null;
  }
  const path = match[0].split("?")[0];
  return path.startsWith("/") ? path : `/${path}`;
};

export const extractMoviesapiPlayerKeyFromBundle = (
  bundleSource: string,
): string | null => {
  for (const pattern of PLAYER_KEY_PATTERNS.slice(0, 3)) {
    const match = bundleSource.match(pattern);
    const key = match?.[1]?.trim();
    if (key && key.length >= 32) {
      return key;
    }
  }

  const aliasMatch = bundleSource.match(PLAYER_KEY_PATTERNS[3]);
  const alias = aliasMatch?.[1];
  if (alias) {
    const literal = bundleSource.match(
      new RegExp(`\\b${alias}=\\\`([^\\\`]+)\\\``),
    );
    const key = literal?.[1]?.trim();
    if (key && key.length >= 32) {
      return key;
    }
  }

  return null;
};

export const buildMoviesapiShellUrl = (input: ScrapeMediaInput): string => {
  if (input.mediaType === "movie") {
    return `${MOVIESAPI_ORIGIN}/movie/${input.tmdbId}`;
  }

  const season = input.seasonNumber ?? 1;
  const episode = input.episodeNumber ?? 1;
  return `${MOVIESAPI_ORIGIN}/tv/${input.tmdbId}/${season}/${episode}`;
};

export const buildMoviesapiVidoraApiPath = (
  input: ScrapeMediaInput,
): string | null => {
  if (input.mediaType === "movie") {
    return `/movie/${input.tmdbId}`;
  }

  const season = input.seasonNumber;
  const episode = input.episodeNumber;
  if (season === undefined || episode === undefined) {
    return null;
  }

  return `/tv/${input.tmdbId}/${season}/${episode}`;
};

export const buildMoviesapiVidoraApiUrl = (apiPath: string): string =>
  `${MOVIESAPI_VIDORA_API_PREFIX}${apiPath}`;

export type MoviesapiVidoraTrack = {
  file?: string;
  label?: string;
  language?: string;
};

export type MoviesapiVidoraSource = {
  url?: string;
  file_code?: string;
  source?: string;
  /** Spoken audio on this file. Subtitle tracks stay on `tracks`. */
  language?: string;
  lang?: string;
  tracks?: MoviesapiVidoraTrack[];
};

export type MoviesapiVidoraPayload = {
  result?: boolean;
  message?: string;
  sources?: MoviesapiVidoraSource[];
  title?: string;
  tracks?: MoviesapiVidoraTrack[];
};

export type MoviesapiParsedStream = {
  url: string;
  label: string;
  kind: "hls" | "mp4";
  language?: string;
};

const isPlayableStreamUrl = (url: string): boolean =>
  /^https?:\/\//i.test(url) &&
  (/\.m3u8(?:[?#]|$)/i.test(url) || /\.mp4(?:[?#]|$)/i.test(url));

const streamKindFromUrl = (url: string): "hls" | "mp4" =>
  /\.mp4(?:[?#]|$)/i.test(url) ? "mp4" : "hls";

const moviesapiSpokenLanguage = (
  source: MoviesapiVidoraSource,
): string | null =>
  spokenLanguageCode(source.language) ??
  spokenLanguageCode(source.lang) ??
  spokenLanguageCode(source.source);

const scoreMoviesapiStream = (stream: MoviesapiParsedStream): number => {
  let score = stream.kind === "hls" ? 4 : 1;
  const height = stream.label.match(/(\d{3,4})p/i)?.[1];
  if (height) {
    score += Number.parseInt(height, 10) / 1000;
  }
  return score;
};

export const parseMoviesapiVidoraStreams = (
  payload: MoviesapiVidoraPayload,
): MoviesapiParsedStream[] => {
  if (payload.result !== true) {
    return [];
  }

  const sources = Array.isArray(payload.sources) ? payload.sources : [];
  const seen = new Set<string>();
  const streams: MoviesapiParsedStream[] = [];

  for (const [index, source] of sources.entries()) {
    const url = source.url?.trim();
    if (!url || !isPlayableStreamUrl(url) || seen.has(url)) {
      continue;
    }
    seen.add(url);
    const kind = streamKindFromUrl(url);
    const language = moviesapiSpokenLanguage(source);
    const labelParts = [
      source.source?.trim() || "moviesapi",
      kind === "hls" ? "HLS" : "MP4",
      sources.length > 1 ? `#${index + 1}` : null,
    ].filter(Boolean);
    registerMoviesapiStreamHostname(url);
    streams.push({
      url,
      label: labelParts.join(" · "),
      kind,
      ...(language ? { language } : {}),
    });
  }

  const ranked = streams.sort(
    (left, right) => scoreMoviesapiStream(right) - scoreMoviesapiStream(left),
  );
  const english = ranked.filter((stream) => stream.language === "en");
  if (english.length === 0 || english.length === ranked.length) return ranked;
  return [...english, ...ranked.filter((stream) => stream.language !== "en")];
};

const absolutizeMoviesapiVidoraPath = (path: string): string => {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  if (path.startsWith("/api/vidora/")) {
    return `${MOVIESAPI_ORIGIN}${path}`;
  }
  if (path.startsWith("/")) {
    return `${MOVIESAPI_ORIGIN}${path}`;
  }
  return `${MOVIESAPI_ORIGIN}/api/vidora/${path}`;
};

export const mapMoviesapiVidoraSubtitles = (
  payload: MoviesapiVidoraPayload,
): ScrapeSubtitle[] | undefined => {
  const trackLists = [
    ...(Array.isArray(payload.sources)
      ? payload.sources.flatMap((source) => source.tracks ?? [])
      : []),
    ...(Array.isArray(payload.tracks) ? payload.tracks : []),
  ];

  const subtitles: ScrapeSubtitle[] = [];
  const seen = new Set<string>();

  for (const track of trackLists) {
    const file = track.file?.trim();
    if (!file) {
      continue;
    }
    const url = absolutizeMoviesapiVidoraPath(file);
    if (seen.has(url)) {
      continue;
    }
    seen.add(url);
    const label = track.label?.trim() || track.language?.trim() || "Subtitles";
    const lang = (track.language?.trim() || label).slice(0, 32);
    subtitles.push({
      lang,
      label,
      url,
      referer: MOVIESAPI_REFERER,
      format: "vtt",
      source: "moviesapi",
    });
  }

  return subtitles.length > 0 ? subtitles : undefined;
};
