import { scrapeFetchText } from "../fetch";
import {
  SCRAPE_PLAY_PROBE_RETRY_ATTEMPTS,
  SCRAPE_PLAY_PROBE_TIMEOUT_MS,
  probeScrapePlaybackPath,
} from "../playback-probe";
import { firstOkInBatches } from "../race-first";
import { rankSourcesHlsFirst } from "../source-resolve";
import {
  decryptXPassDataResponse,
  extractXPassDataBuild,
  extractXPassDataUrl,
  extractXPassPlayerScriptPath,
  playlistPathsFromXPassBackups,
  XPASS_DATA_BUILD,
} from "../xpass-data";
import type { ScrapeMediaInput, ScrapeQuality, ScrapeResult } from "../types";
import { scrapeVidSrcMirrorEmbed } from "./vidsrc";

const XPASS_ORIGIN = "https://play.xpass.top";
const TWOEMBED_API = "https://api.2embed.cc";

type TwoEmbedMovie = {
  imdb_id?: string;
};

type XPassPlaylist = {
  playlist?: Array<{
    sources?: Array<{
      file?: string;
      url?: string;
      label?: string;
      type?: string;
    }>;
  }>;
};

const PLAYLIST_PATH_FALLBACK =
  /(?:mvid|meg\/(?:tv|movie)|vip|mdata|vxr|vrk)\/[^"'\s<>]+\/playlist\.json/g;

const MAX_XPASS_PLAYLISTS = 12;
/**
 * Walk this many playlist files, three at a time, and stop at the first that
 * plays. Stranger Things' first servers 403 the segment; a later one plays.
 */
const MAX_XPASS_PLAYLIST_ATTEMPTS = 8;
export const XPASS_PLAYABLE_CANDIDATE_BATCH = 3;

const xpassFetchOptions = {
  timeoutMs: SCRAPE_PLAY_PROBE_TIMEOUT_MS,
  retryAttempts: SCRAPE_PLAY_PROBE_RETRY_ATTEMPTS,
};

const XPASS_BUILD_TTL_MS = 60 * 60_000;
let cachedXPassBuild: { value: string; expiresAt: number } = {
  value: XPASS_DATA_BUILD,
  expiresAt: Date.now() + XPASS_BUILD_TTL_MS,
};

const refreshXPassDataBuild = async (signal?: AbortSignal): Promise<string> => {
  try {
    const boot = await scrapeFetchText(
      `${XPASS_ORIGIN}/static/mainmini.js`,
      { Referer: `${XPASS_ORIGIN}/` },
      { ...xpassFetchOptions, signal },
    );
    const playerPath =
      boot.status === 200 ? extractXPassPlayerScriptPath(boot.text) : null;
    if (!playerPath) {
      return cachedXPassBuild.value;
    }
    const player = await scrapeFetchText(
      new URL(playerPath, XPASS_ORIGIN).toString(),
      { Referer: `${XPASS_ORIGIN}/` },
      { ...xpassFetchOptions, signal },
    );
    const build =
      player.status === 200 ? extractXPassDataBuild(player.text) : null;
    if (build) {
      cachedXPassBuild = {
        value: build,
        expiresAt: Date.now() + XPASS_BUILD_TTL_MS,
      };
    }
  } catch {
    void 0;
  }
  return cachedXPassBuild.value;
};

type XPassBackupEntry = {
  url?: unknown;
};

const pushPlaylistPath = (paths: string[], seen: Set<string>, raw: string) => {
  const path = raw.replace(/^\//, "");
  if (!path.includes("playlist.json") || seen.has(path)) {
    return;
  }
  seen.add(path);
  paths.push(path);
};

export const extractXPassPlaylistPaths = (html: string): string[] => {
  const paths: string[] = [];
  const seen = new Set<string>();

  const playlistMatch = html.match(
    /"playlist"\s*:\s*"(\/?[^"]+\/playlist\.json)"/,
  );
  if (playlistMatch?.[1]) {
    pushPlaylistPath(paths, seen, playlistMatch[1]);
  }

  const backupsMatch = html.match(/var backups=(\[[\s\S]*?\])\s*<\/script>/);
  if (backupsMatch?.[1]) {
    try {
      const backups = JSON.parse(backupsMatch[1]) as XPassBackupEntry[];
      for (const backup of backups) {
        if (typeof backup.url === "string") {
          pushPlaylistPath(paths, seen, backup.url);
        }
      }
    } catch {
      void 0;
    }
  }

  for (const match of html.matchAll(PLAYLIST_PATH_FALLBACK)) {
    if (match[0]) {
      pushPlaylistPath(paths, seen, match[0]);
    }
  }

  return paths.slice(0, MAX_XPASS_PLAYLISTS);
};

export const extractXPassPlaylistPath = (html: string): string | null =>
  extractXPassPlaylistPaths(html)[0] ?? null;

const resolveXPassPlaylistPaths = async (
  embedHtml: string,
  embedPageUrl: string,
  signal?: AbortSignal,
): Promise<string[]> => {
  const inlinePaths = extractXPassPlaylistPaths(embedHtml);
  if (inlinePaths.length > 0) {
    return inlinePaths;
  }

  const dataUrlPath = extractXPassDataUrl(embedHtml);
  if (!dataUrlPath) {
    return [];
  }

  const dataUrl = new URL(dataUrlPath, XPASS_ORIGIN);
  const token = dataUrl.searchParams.get("token");
  if (!token) {
    return [];
  }

  let encrypted: { status: number; text: string };
  try {
    encrypted = await scrapeFetchText(
      dataUrl.toString(),
      {
        Referer: embedPageUrl,
        Accept: "*/*",
      },
      { ...xpassFetchOptions, signal },
    );
  } catch {
    return [];
  }

  if (encrypted.status !== 200 || encrypted.text.trim().length === 0) {
    return [];
  }

  const hostname = dataUrl.hostname.toLowerCase();
  const decryptBackups = (build: string) =>
    decryptXPassDataResponse(encrypted.text, {
      hostname,
      dataPathname: dataUrl.pathname,
      token,
      embedContext: embedPageUrl,
      build,
    });

  try {
    const backups = await decryptBackups(cachedXPassBuild.value);
    return playlistPathsFromXPassBackups(backups).slice(0, MAX_XPASS_PLAYLISTS);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (
      message.includes("not allowed") ||
      message.includes("invalid") ||
      message.includes("expired")
    ) {
      return [];
    }
  }

  try {
    const build = await refreshXPassDataBuild(signal);
    const backups = await decryptBackups(build);
    return playlistPathsFromXPassBackups(backups).slice(0, MAX_XPASS_PLAYLISTS);
  } catch {
    return [];
  }
};

const resolveImdbId = async (
  input: ScrapeMediaInput,
): Promise<string | null> => {
  const response = await scrapeFetchText(
    `${TWOEMBED_API}/movie?tmdb_id=${input.tmdbId}`,
    { Accept: "application/json" },
    { ...xpassFetchOptions, signal: input.signal },
  );

  if (response.status !== 200) {
    return null;
  }

  try {
    const payload = JSON.parse(response.text) as TwoEmbedMovie;
    return payload.imdb_id ?? null;
  } catch {
    return null;
  }
};

/**
 * TV embeds use TMDB ids — IMDB paths can resolve to tmdb 0 on niche/anime titles.
 * Movies start with TMDB and can retry with IMDb if validation fails.
 */
export const buildXPassEmbedPath = (
  input: ScrapeMediaInput,
  imdbId: string | null,
): string | null => {
  if (input.mediaType === "movie") {
    const id = imdbId?.trim() || String(input.tmdbId);
    if (!id) {
      return null;
    }
    return `e/movie/${id}?autostart=true`;
  }

  return `e/tv/${input.tmdbId}/${input.seasonNumber ?? 1}/${input.episodeNumber ?? 1}?autostart=true`;
};

const isPlayableCandidate = (file: string): boolean =>
  file.startsWith("http") &&
  !file.includes("/video/error") &&
  (file.includes(".m3u8") ||
    file.includes("cf-master") ||
    file.includes(".txt") ||
    file.includes("1x2.space") ||
    file.includes("m3u8-proxy") ||
    file.includes("/enproxy/") ||
    file.includes("/pl/"));

const tryVidSrcMirrorFallback = async (
  input: ScrapeMediaInput,
  error: string,
): Promise<ScrapeResult> => {
  const alternate = await scrapeVidSrcMirrorEmbed(input);
  return alternate.ok
    ? { ...alternate, providerId: "2embed" }
    : { ok: false, providerId: "2embed", error };
};

const qualitiesFromXPassPlaylist = (
  text: string,
  seenUrls: Set<string>,
): ScrapeQuality[] => {
  let payload: XPassPlaylist;
  try {
    payload = JSON.parse(text) as XPassPlaylist;
  } catch {
    return [];
  }

  const sources =
    payload.playlist?.flatMap((entry) => entry.sources ?? []) ?? [];
  const streamSources = rankSourcesHlsFirst(
    sources.filter((source) =>
      isPlayableCandidate(source.file ?? source.url ?? ""),
    ),
    (source) => source.file ?? source.url ?? null,
  );

  const ranked: ScrapeQuality[] = [];
  for (const source of streamSources) {
    const candidate = source.file ?? source.url ?? "";
    if (!candidate || seenUrls.has(candidate)) {
      continue;
    }
    seenUrls.add(candidate);
    ranked.push({
      label: source.label?.trim() || `Source ${ranked.length + 1}`,
      url: candidate,
      referer: XPASS_ORIGIN,
    });
  }
  return ranked;
};

const openXPassEmbed = async (
  embedPath: string,
  signal?: AbortSignal,
): Promise<{ embedPageUrl: string; playlistPaths: string[] } | null> => {
  const embedPageUrl = `${XPASS_ORIGIN}/${embedPath}`;
  const embedPage = await scrapeFetchText(
    embedPageUrl,
    { Referer: `${XPASS_ORIGIN}/` },
    { ...xpassFetchOptions, signal },
  );
  if (embedPage.status !== 200) {
    return null;
  }

  const playlistPaths = await resolveXPassPlaylistPaths(
    embedPage.text,
    embedPageUrl,
    signal,
  );
  if (playlistPaths.length === 0) {
    return null;
  }
  return { embedPageUrl, playlistPaths };
};

const probeXPassPlaylist = async (
  playlistPath: string,
  embedPageUrl: string,
  seenUrls: Set<string>,
  signal?: AbortSignal,
): Promise<{
  winner: ScrapeQuality;
  alternates: ScrapeQuality[];
} | null> => {
  let playlistResponse: { status: number; text: string };
  try {
    playlistResponse = await scrapeFetchText(
      `${XPASS_ORIGIN}/${playlistPath}`,
      {
        Referer: embedPageUrl,
        Accept: "application/json",
      },
      { ...xpassFetchOptions, signal },
    );
  } catch {
    return null;
  }

  if (playlistResponse.status !== 200) {
    return null;
  }

  const candidates = qualitiesFromXPassPlaylist(
    playlistResponse.text,
    seenUrls,
  );
  if (candidates.length === 0) {
    return null;
  }

  const winner = await firstOkInBatches(
    candidates,
    async (quality, candidateSignal) => {
      const ok = await probeScrapePlaybackPath(
        {
          url: quality.url,
          referer: quality.referer ?? XPASS_ORIGIN,
        },
        "hls",
        { signal: candidateSignal },
      );
      return ok ? quality : null;
    },
    XPASS_PLAYABLE_CANDIDATE_BATCH,
    { signal },
  );
  if (!winner) {
    return null;
  }

  return {
    winner: winner.item,
    alternates: candidates.filter((quality) => quality.url !== winner.item.url),
  };
};

export async function scrapeXPass(
  input: ScrapeMediaInput,
): Promise<ScrapeResult> {
  const providerId = "2embed";

  try {
    const primaryPath = buildXPassEmbedPath(input, null);
    const seenUrls = new Set<string>();

    const probeEmbed = (
      opened: NonNullable<Awaited<ReturnType<typeof openXPassEmbed>>>,
    ) =>
      firstOkInBatches(
        opened.playlistPaths.slice(0, MAX_XPASS_PLAYLIST_ATTEMPTS),
        (playlistPath, signal) =>
          probeXPassPlaylist(
            playlistPath,
            opened.embedPageUrl,
            seenUrls,
            signal,
          ),
        XPASS_PLAYABLE_CANDIDATE_BATCH,
        { signal: input.signal },
      );

    let opened = primaryPath
      ? await openXPassEmbed(primaryPath, input.signal)
      : null;
    let probed = opened ? await probeEmbed(opened) : null;
    if (!probed && input.mediaType === "movie" && !input.signal?.aborted) {
      const imdbId = await resolveImdbId(input);
      const imdbPath = imdbId ? buildXPassEmbedPath(input, imdbId) : null;
      if (imdbPath && imdbPath !== primaryPath) {
        const alternate = await openXPassEmbed(imdbPath, input.signal);
        if (alternate) {
          opened = alternate;
          probed = await probeEmbed(alternate);
        }
      }
    }

    if (!probed) {
      return tryVidSrcMirrorFallback(
        input,
        opened
          ? "2Embed returned no playable internal servers"
          : "XPass playlist path missing",
      );
    }

    return {
      ok: true,
      providerId,
      streamUrl: probed.value.winner.url,
      validated: true,
      referer: probed.value.winner.referer ?? XPASS_ORIGIN,
      qualities:
        probed.value.alternates.length > 0
          ? probed.value.alternates
          : undefined,
    };
  } catch (error) {
    return {
      ok: false,
      providerId,
      error:
        error instanceof Error
          ? error.message
          : "XPass scrape failed unexpectedly",
    };
  }
}
