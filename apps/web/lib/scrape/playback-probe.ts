import { readBoundedBody } from "@/lib/http/read-bounded-body";
import { isOkCdnHlsUrl } from "./anime/allanime-stream-url";
import { cancelResponseBody } from "./fetch";
import {
  fetchScrapePlaybackUpstream,
  type ScrapePlaybackFetchOptions,
} from "./playback-fetch";
import {
  type ScrapePlaybackToken,
  isDisguisedHlsSegment,
  isPlaylistResponse,
  resolveKaaSegmentFallbackUrls,
} from "./playback";
import { resolveScrapePlaybackUpstreamUrl } from "./playback-upstream-resolve";
import { hlsSpokenAudioLanguages } from "./spoken-audio";
import { looksLikeHlsStreamUrl, type StreamKind } from "./stream-url-patterns";
import {
  extractHlsProbeTargets,
  isValidHlsAssetResponse,
} from "./validate-stream";
import { isHevcOnlyHlsPlaylist, isPoisonedHlsPlaylistBody } from "./hls-poison";
import { maxHlsVideoHeight } from "./hls-media-renditions";
import { isVixsrcStubPlaylistBody } from "./vixsrc-stub";
import { decodeObfuscatedHlsBody } from "./hls-body";
import { headLooksTextual } from "./media-sniff";
import { resolveHlsPlaylistUrl } from "./hls-url";
import {
  PROBED_PLAYLIST_MAX_BYTES,
  rememberProbedHlsPlaylist,
} from "./probed-hls-playlists";

async function readProbePlaylist(response: Response) {
  const bytes = await readBoundedBody(response, PROBED_PLAYLIST_MAX_BYTES + 1);
  return {
    body: new TextDecoder().decode(
      bytes.subarray(0, PROBED_PLAYLIST_MAX_BYTES),
    ),
    complete:
      bytes.length <= PROBED_PLAYLIST_MAX_BYTES && response.status === 200,
  };
}

const looksLikeHlsPlaylistBody = (body: string): boolean =>
  decodeObfuscatedHlsBody(body).includes("#EXTM3U");

const looksLikeDashManifestBody = (body: string): boolean =>
  body.includes("<MPD") || /\bmpd\b/i.test(body);

const shouldTreatAsHlsPlaylist = (
  targetUrl: string,
  contentType: string | null,
  body: string,
): boolean => {
  if (!looksLikeHlsPlaylistBody(body) || isDisguisedHlsSegment(targetUrl)) {
    return false;
  }

  return (
    isPlaylistResponse(targetUrl, contentType) ||
    looksLikeHlsStreamUrl(targetUrl) ||
    /mpegurl|m3u8|text\/|json|octet-stream|binary/i.test(contentType ?? "")
  );
};

export type ProbeScrapePlaybackPathOptions = Pick<
  ScrapePlaybackFetchOptions,
  "timeoutMs" | "retryAttempts" | "signal"
> & {
  /**
   * Playlist already downloaded for this exact URL. Skips the opening GET.
   * Child playlists and media segments are still fetched.
   */
  playlistBody?: string;
  /**
   * Accept a media playlist that contains #EXTINF without fetching a segment.
   * Use only when that CDN's segments are already known to play with the
   * same referer. Masters are still followed to the media playlist.
   */
  skipSegmentProof?: boolean;
  /**
   * The one rendition whose segment was proved. Height and spoken-audio
   * tags come from that rendition only. playableUrl is its media playlist
   * when that height is at least 720.
   */
  measured?: {
    maxVideoHeight?: number;
    audioLanguages?: string[];
    playableUrl?: string;
  };
};

const HLS_RENDITION_HEIGHT_FLOOR = 720;
const HLS_VARIANT_PROBE_LIMIT = 3;
const HLS_RESOLUTION_HEIGHT = /RESOLUTION=\d+x(\d{3,4})/i;

type HlsRenditionRef = {
  url: string;
  height: number;
};

type LoadedHlsRendition = HlsRenditionRef & {
  requestedUrl: string;
  body: string;
  complete: boolean;
  audioLanguages: string[];
};

const listMasterRenditions = (
  body: string,
  playlistUrl: string,
): HlsRenditionRef[] => {
  const renditions: HlsRenditionRef[] = [];
  const seen = new Set<string>();
  let expectsVariant = false;
  let pendingHeight = 0;

  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("#EXT-X-STREAM-INF:")) {
      expectsVariant = true;
      const resolution = HLS_RESOLUTION_HEIGHT.exec(line);
      const height = resolution?.[1] ? Number.parseInt(resolution[1], 10) : 0;
      pendingHeight = Number.isFinite(height) ? height : 0;
      continue;
    }
    if (!expectsVariant || !line || line.startsWith("#")) {
      continue;
    }
    expectsVariant = false;
    const url = resolveHlsPlaylistUrl(line, playlistUrl);
    if (!url || seen.has(url)) {
      continue;
    }
    seen.add(url);
    renditions.push({ url, height: pendingHeight });
  }

  return renditions;
};

/**
 * Some proved media playlists name the rung in the path (`/720/index.m3u8`)
 * and omit RESOLUTION. The master proxy URL does not.
 */
const playlistPathHeight = (pathname: string): number => {
  const match = pathname.match(/\/(2160|1440|1080|720|480|360)p?\//i);
  const height = match?.[1] ? Number.parseInt(match[1], 10) : 0;
  return Number.isFinite(height) ? height : 0;
};

export const heightFromProvedPlaylistUrl = (url: string): number => {
  const heights: number[] = [];
  const collect = (value: string) => {
    try {
      const parsed = new URL(value);
      const height = playlistPathHeight(parsed.pathname);
      if (height > 0) heights.push(height);
      const nested =
        parsed.searchParams.get("url") ?? parsed.searchParams.get("u");
      if (nested && nested !== value) collect(nested);
    } catch {
      // A relative playlist path still names the rung.
      const height = playlistPathHeight(value);
      if (height > 0) heights.push(height);
    }
  };
  collect(url);
  return heights.at(-1) ?? 0;
};

/** Spoken audio on this media playlist. A master lists sibling groups, so it contributes none. */
const renditionAudioLanguages = (body: string): string[] =>
  body.includes("#EXT-X-STREAM-INF") ? [] : hlsSpokenAudioLanguages(body);

const publishProvedRendition = (
  options: ProbeScrapePlaybackPathOptions,
  proved: { height: number; body: string; mediaPlaylistUrl: string },
): void => {
  const measured = options.measured;
  if (!measured) {
    return;
  }

  const fromPlaylistUrl = heightFromProvedPlaylistUrl(proved.mediaPlaylistUrl);
  const height =
    proved.height > 0
      ? proved.height
      : maxHlsVideoHeight(proved.body) || fromPlaylistUrl;
  measured.maxVideoHeight = height > 0 ? height : undefined;
  const audioLanguages = renditionAudioLanguages(proved.body);
  measured.audioLanguages = audioLanguages.length ? audioLanguages : undefined;
  measured.playableUrl =
    height >= HLS_RENDITION_HEIGHT_FLOOR &&
    proved.mediaPlaylistUrl.startsWith("https://") &&
    proved.mediaPlaylistUrl.includes(".m3u8")
      ? proved.mediaPlaylistUrl
      : undefined;
};

/**
 * HD renditions are proved before a known sub-720 sibling. The fetch cap
 * stays on the tallest HD rows; English reordering happens after the bodies
 * are loaded.
 */
const renditionProbePlan = (
  renditions: HlsRenditionRef[],
): { primary: HlsRenditionRef[]; fallback: HlsRenditionRef[] } => {
  const tall = renditions.filter(
    (rendition) => rendition.height >= HLS_RENDITION_HEIGHT_FLOOR,
  );
  if (!tall.length) {
    return {
      primary: renditions.slice(0, HLS_VARIANT_PROBE_LIMIT),
      fallback: [],
    };
  }

  const primary = [...tall]
    .sort((left, right) => right.height - left.height)
    .slice(0, HLS_VARIANT_PROBE_LIMIT);
  const chosen = new Set(primary.map((rendition) => rendition.url));
  return {
    primary,
    fallback: renditions
      .filter((rendition) => !chosen.has(rendition.url))
      .slice(0, HLS_VARIANT_PROBE_LIMIT),
  };
};

const preferEnglishHdRendition = (
  left: LoadedHlsRendition,
  right: LoadedHlsRendition,
): number => {
  const english =
    Number(right.audioLanguages.includes("en")) -
    Number(left.audioLanguages.includes("en"));
  if (english) {
    return english;
  }
  return right.height - left.height;
};

export const SCRAPE_PLAY_PROBE_TIMEOUT_MS = 8_000;
export const SCRAPE_PLAY_PROBE_RETRY_ATTEMPTS = 1;

export const withScrapePlayProbeOptions = (
  options: ProbeScrapePlaybackPathOptions = {},
): ProbeScrapePlaybackPathOptions => ({
  timeoutMs: options.timeoutMs ?? SCRAPE_PLAY_PROBE_TIMEOUT_MS,
  retryAttempts: options.retryAttempts ?? SCRAPE_PLAY_PROBE_RETRY_ATTEMPTS,
  signal: options.signal,
  skipSegmentProof: options.skipSegmentProof,
  measured: options.measured,
});

const fetchWithKaaFallback = async (
  upstreamUrl: string,
  referer: string | undefined,
  cookies: string | undefined,
  rangeHeader: string | null,
  fetchOptions: ProbeScrapePlaybackPathOptions = {},
): Promise<{ response: Response; url: string }> => {
  let response = await fetchScrapePlaybackUpstream(upstreamUrl, referer, {
    rangeHeader,
    cookies,
    ...fetchOptions,
  });
  let url = upstreamUrl;

  if (response.status === 403) {
    for (const fallbackUrl of resolveKaaSegmentFallbackUrls(upstreamUrl)) {
      await cancelResponseBody(response);
      response = await fetchScrapePlaybackUpstream(fallbackUrl, referer, {
        rangeHeader,
        cookies,
        ...fetchOptions,
      });
      url = fallbackUrl;
      if (response.ok || response.status !== 403) {
        break;
      }
    }
  }

  return { response, url };
};

const probeHlsAssetThroughPlaybackPath = async (
  assetUrl: string,
  referer: string | undefined,
  cookies: string | undefined,
  fetchOptions: ProbeScrapePlaybackPathOptions = {},
): Promise<boolean> => {
  const candidates = [assetUrl, ...resolveKaaSegmentFallbackUrls(assetUrl)];

  for (const candidate of candidates) {
    const response = await fetchScrapePlaybackUpstream(candidate, referer, {
      cookies,
      rangeHeader: "bytes=0-1023",
      ...fetchOptions,
    });
    if (!response.ok) {
      await cancelResponseBody(response);
      continue;
    }

    const contentType = response.headers.get("content-type") ?? "";
    const bytes = await readBoundedBody(response, 1024);
    if (isValidHlsAssetResponse(contentType, bytes)) {
      return true;
    }
  }

  return false;
};

const loadVariantPlaylist = async (
  rendition: HlsRenditionRef,
  referer: string | undefined,
  cookies: string | undefined,
  fetchOptions: ProbeScrapePlaybackPathOptions,
): Promise<LoadedHlsRendition | null> => {
  try {
    const { response, url } = await fetchWithKaaFallback(
      rendition.url,
      referer,
      cookies,
      null,
      fetchOptions,
    );
    const contentType = response.headers.get("content-type") ?? "";
    if (!response.ok || contentType.includes("text/html")) {
      await cancelResponseBody(response);
      return null;
    }
    const child = await readProbePlaylist(response);
    const body = decodeObfuscatedHlsBody(child.body);
    if (
      !looksLikeHlsPlaylistBody(body) ||
      isPoisonedHlsPlaylistBody(body) ||
      isHevcOnlyHlsPlaylist(body)
    ) {
      return null;
    }
    return {
      url,
      requestedUrl: rendition.url,
      height: rendition.height,
      body,
      complete: child.complete,
      audioLanguages: renditionAudioLanguages(body),
    };
  } catch {
    // One rendition can fail independently of its siblings.
    return null;
  }
};

const probeHlsThroughPlaybackPath = async (
  playlistUrl: string,
  body: string,
  referer: string | undefined,
  cookies: string | undefined,
  fetchOptions: ProbeScrapePlaybackPathOptions = {},
  depth = 0,
  renditionHeight = 0,
): Promise<boolean> => {
  const maxDepth = isOkCdnHlsUrl(playlistUrl) ? 5 : 2;
  if (!looksLikeHlsPlaylistBody(body) || depth > maxDepth) {
    return false;
  }

  if (isPoisonedHlsPlaylistBody(body) || isHevcOnlyHlsPlaylist(body)) {
    return false;
  }

  const { childPlaylist, requiredAssets } = extractHlsProbeTargets(
    body,
    playlistUrl,
  );

  if (childPlaylist) {
    const listed = listMasterRenditions(body, playlistUrl);
    const renditions = listed.length
      ? listed
      : [{ url: childPlaylist, height: renditionHeight }];
    const { primary, fallback } = renditionProbePlan(renditions);
    const proveLoaded = async (candidates: HlsRenditionRef[]) => {
      const loaded: LoadedHlsRendition[] = [];
      for (const candidate of candidates) {
        if (fetchOptions.signal?.aborted) return false;
        const playlist = await loadVariantPlaylist(
          candidate,
          referer,
          cookies,
          fetchOptions,
        );
        if (playlist) loaded.push(playlist);
      }
      // English on this HD rendition beats a taller sibling that speaks something else.
      loaded.sort(preferEnglishHdRendition);
      for (const playlist of loaded) {
        if (fetchOptions.signal?.aborted) return false;
        const proved = await probeHlsThroughPlaybackPath(
          playlist.url,
          playlist.body,
          referer,
          cookies,
          fetchOptions,
          depth + 1,
          playlist.height,
        );
        if (!proved) continue;
        if (
          playlist.complete &&
          playlist.url === playlist.requestedUrl &&
          !fetchOptions.signal?.aborted
        ) {
          rememberProbedHlsPlaylist(
            playlist.url,
            referer,
            cookies,
            playlist.body,
          );
        }
        return true;
      }
      return false;
    };

    if (fetchOptions.signal?.aborted) return false;
    if (await proveLoaded(primary)) return true;
    if (fetchOptions.signal?.aborted || !fallback.length) return false;
    return proveLoaded(fallback);
  }

  const provedHeight =
    renditionHeight > 0 ? renditionHeight : maxHlsVideoHeight(body);
  const publish = () =>
    publishProvedRendition(fetchOptions, {
      height: provedHeight,
      body,
      mediaPlaylistUrl: playlistUrl,
    });

  if (
    fetchOptions.skipSegmentProof &&
    /#EXTINF:/i.test(body) &&
    !body.includes("#EXT-X-STREAM-INF")
  ) {
    publish();
    return true;
  }

  if (requiredAssets.length === 0) {
    return false;
  }

  for (const assetUrl of requiredAssets) {
    const normalized = assetUrl;
    if (
      !(await probeHlsAssetThroughPlaybackPath(
        normalized,
        referer,
        cookies,
        fetchOptions,
      ))
    ) {
      return false;
    }
  }

  publish();
  return true;
};

const reusablePlaylistBody = (body: string | undefined): string | undefined => {
  if (!body?.includes("#EXTM3U")) {
    return undefined;
  }
  return body.length > PROBED_PLAYLIST_MAX_BYTES
    ? body.slice(0, PROBED_PLAYLIST_MAX_BYTES)
    : body;
};

const probePlaylistBody = async (
  resolvedUrl: string,
  requestUrl: string,
  rawBody: string,
  contentType: string | null,
  payload: ScrapePlaybackToken,
  kind: StreamKind,
  probeOptions: ProbeScrapePlaybackPathOptions,
): Promise<boolean> => {
  const body = decodeObfuscatedHlsBody(rawBody);

  if (isVixsrcStubPlaylistBody(resolvedUrl, body)) {
    return false;
  }

  if (isPoisonedHlsPlaylistBody(body)) {
    return false;
  }

  if (kind === "dash") {
    return looksLikeDashManifestBody(body);
  }

  if (!shouldTreatAsHlsPlaylist(requestUrl, contentType, body)) {
    return false;
  }

  if (isOkCdnHlsUrl(requestUrl) && body.includes("#EXTM3U")) {
    if (!body.includes("#EXT-X-STREAM-INF")) {
      publishProvedRendition(probeOptions, {
        height: 0,
        body,
        mediaPlaylistUrl: requestUrl,
      });
    }
    return true;
  }

  return probeHlsThroughPlaybackPath(
    requestUrl,
    body,
    payload.referer,
    payload.cookies,
    probeOptions,
  );
};

/**
 * Prove the stream works under the same egress policy as `/api/scrape/play`
 * (headers + curl fallback + KAA host rotation), including one media segment
 * for HLS. Call this before returning scrape `ok`.
 */
export async function probeScrapePlaybackPath(
  payload: ScrapePlaybackToken,
  kind: StreamKind = "hls",
  options: ProbeScrapePlaybackPathOptions = {},
): Promise<boolean> {
  const playlistBody = reusablePlaylistBody(options.playlistBody);
  const probeOptions = withScrapePlayProbeOptions(options);
  try {
    const resolvedUrl = await resolveScrapePlaybackUpstreamUrl(
      payload.url,
      payload.refresh,
    );

    if (playlistBody && kind !== "mp4" && resolvedUrl === payload.url) {
      const playable = await probePlaylistBody(
        resolvedUrl,
        resolvedUrl,
        playlistBody,
        "application/vnd.apple.mpegurl",
        payload,
        kind,
        probeOptions,
      );
      if (
        playable &&
        kind === "hls" &&
        !options.signal?.aborted &&
        playlistBody === options.playlistBody
      ) {
        rememberProbedHlsPlaylist(
          resolvedUrl,
          payload.referer,
          payload.cookies,
          playlistBody,
        );
      }
      return playable;
    }

    const rangeHeader = kind === "mp4" ? "bytes=0-511" : null;
    const { response, url } = await fetchWithKaaFallback(
      resolvedUrl,
      payload.referer,
      payload.cookies,
      rangeHeader,
      probeOptions,
    );

    if (!response.ok) {
      await cancelResponseBody(response);
      return false;
    }

    if (kind === "mp4") {
      const bytes = await readBoundedBody(response, 512);
      if (bytes.length === 0) {
        return false;
      }
      const contentType = response.headers.get("content-type") ?? "";
      if (contentType.includes("text/html") || headLooksTextual(bytes)) {
        return false;
      }
      return true;
    }

    const playlist = await readProbePlaylist(response);
    const playable = await probePlaylistBody(
      resolvedUrl,
      url,
      playlist.body,
      response.headers.get("content-type"),
      payload,
      kind,
      probeOptions,
    );
    if (
      playable &&
      kind === "hls" &&
      playlist.complete &&
      url === resolvedUrl &&
      !options.signal?.aborted
    ) {
      rememberProbedHlsPlaylist(
        url,
        payload.referer,
        payload.cookies,
        decodeObfuscatedHlsBody(playlist.body),
      );
    }
    return playable;
  } catch {
    return false;
  }
}

export { looksLikeHlsPlaylistBody, shouldTreatAsHlsPlaylist };
