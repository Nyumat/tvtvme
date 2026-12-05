import { createDecipheriv } from "node:crypto";

import { cancelResponseBody, scrapeFetch, scrapeFetchText } from "./fetch";
import {
  refererForJustanimeStreamUrl,
  wrapJustanimeMegaplayStreamUrl,
} from "./justanime-momo-proxy";
import { isSoftSubtitleTrack } from "./linked-config";
import type { ScrapeSubtitle } from "./types";

const MEGAPLAY_WATCHING_ONL_MASTER = "https://cdn.watching.onl/anime";
const MEGAPLAY_HASH_MASTER =
  /(?:^|\/)([a-f0-9]{32})\/([a-f0-9]{32})\/master\.m3u8$/i;
const MEGAPLAY_MIRROR_HOSTNAME =
  /^(?:megap\.)|(?:kotocdn\.site|nekostream\.site|mewstream|mikora\.top|shiora\.(?:top|site)|norami\.top|akirax\.buzz)$/i;

const isMegaplayMirrorHostname = (hostname: string): boolean =>
  hostname.startsWith("megap.") || MEGAPLAY_MIRROR_HOSTNAME.test(hostname);

/** Mirror CDNs fail segment probes; watching.onl serves the same megaplay hashes. */
export const rewriteMegaplayMirrorStreamUrl = (streamUrl: string): string => {
  try {
    const parsed = new URL(streamUrl);
    if (parsed.hostname === "cdn.watching.onl") {
      return streamUrl;
    }
    if (!isMegaplayMirrorHostname(parsed.hostname)) {
      return streamUrl;
    }

    const match = parsed.pathname.match(MEGAPLAY_HASH_MASTER);
    const hashA = match?.[1];
    const hashB = match?.[2];
    if (!hashA || !hashB) {
      return streamUrl;
    }

    return `${MEGAPLAY_WATCHING_ONL_MASTER}/${hashA}/${hashB}/master.m3u8`;
  } catch {
    return streamUrl;
  }
};

export const megaplayPlaybackCandidateUrls = (sourceUrl: string): string[] => {
  const rewritten = rewriteMegaplayMirrorStreamUrl(sourceUrl);
  if (rewritten !== sourceUrl) {
    return [rewritten];
  }

  const wrapped = wrapJustanimeMegaplayStreamUrl(sourceUrl);
  return [...new Set([wrapped, sourceUrl])];
};

export const MEGAPLAY_ORIGIN = "https://megaplay.buzz";

/**
 * MegaPlay `/stream/getSources` now returns an opaque AES-CBC `enc` blob
 * instead of `sources.file`. Key/IV are published in the client bundle
 * (`newclient.min.js`); key is zero-padded to 32 bytes, IV is 16 bytes.
 */
const MEGAPLAY_ENC_KEY = "i?LMTAx0Q6,:}50U";
const MEGAPLAY_ENC_IV = "W0;27ToaUpl_P%'c";

export type MegaplayEncryptedSource = {
  file?: string;
  sources?: { file?: string };
};

export const decryptMegaplayEnc = (
  enc: string,
): MegaplayEncryptedSource | null => {
  try {
    const key = Buffer.concat([
      Buffer.from(MEGAPLAY_ENC_KEY, "utf8"),
      Buffer.alloc(16),
    ]);
    const iv = Buffer.from(MEGAPLAY_ENC_IV, "utf8");
    const normalized = enc.replace(/-/g, "+").replace(/_/g, "/");
    const data = Buffer.from(normalized, "base64");
    const decipher = createDecipheriv("aes-256-cbc", key, iv);
    const plaintext = Buffer.concat([
      decipher.update(data),
      decipher.final(),
    ]).toString("utf8");
    const parsed = JSON.parse(plaintext) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as MegaplayEncryptedSource)
      : null;
  } catch {
    return null;
  }
};

export const megaplaySourceFromPayload = (
  payload: MegaplaySourcesResponse,
): string | null => {
  const direct = payload.sources?.file?.trim();
  if (direct && /^https?:\/\//i.test(direct)) {
    return direct;
  }
  if (typeof payload.enc === "string" && payload.enc.length > 0) {
    const decrypted = decryptMegaplayEnc(payload.enc);
    const file = decrypted?.file ?? decrypted?.sources?.file;
    const trimmed = file?.trim();
    if (trimmed && /^https?:\/\//i.test(trimmed)) {
      return trimmed;
    }
  }
  return null;
};

type MegaplayTrack = {
  file?: string;
  label?: string;
  kind?: string;
  default?: boolean;
};

type MegaplaySourcesResponse = {
  sources?: { file?: string };
  enc?: string;
  tracks?: MegaplayTrack[];
};

/** Numeric getSources ids only — not MAL ids from `/stream/mal/{mal}/{ep}/sub`. */
export const extractNumericMegaplaySourceId = (
  value: string,
): string | null => {
  const fromQuery = value.match(/[?&]id=(\d+)/i)?.[1];
  if (fromQuery) return fromQuery;

  const pathMatch = value.match(
    /megaplay\.buzz\/stream\/(?:s-\d+|embed|e)\/(\d+)/i,
  );
  return pathMatch?.[1] ?? null;
};

export const fetchMegaplaySourcesPayload = async (
  megaplayId: string,
  referer = `${MEGAPLAY_ORIGIN}/`,
): Promise<MegaplaySourcesResponse | null> => {
  const response = await scrapeFetchText(
    `${MEGAPLAY_ORIGIN}/stream/getSources?id=${encodeURIComponent(megaplayId)}`,
    {
      Referer: referer,
      Origin: MEGAPLAY_ORIGIN,
      "X-Requested-With": "XMLHttpRequest",
      Accept: "application/json, text/plain, */*",
    },
  );
  if (response.status !== 200) {
    return null;
  }

  try {
    return JSON.parse(response.text) as MegaplaySourcesResponse;
  } catch {
    return null;
  }
};

const mapMegaplaySubtitles = (
  tracks: MegaplayTrack[] | undefined,
): ScrapeSubtitle[] | undefined => {
  const mapped = (tracks ?? [])
    .filter(
      (track): track is MegaplayTrack & { file: string } =>
        typeof track.file === "string" &&
        /^https?:\/\//i.test(track.file) &&
        isSoftSubtitleTrack(track),
    )
    .map((track) => ({
      lang: track.label?.trim() || "Unknown",
      url: track.file,
      format: /\.srt(?:[?#]|$)/i.test(track.file)
        ? ("srt" as const)
        : ("vtt" as const),
      referer: `${MEGAPLAY_ORIGIN}/`,
    }));

  return mapped.length > 0 ? mapped : undefined;
};

export const resolveMegaplaySourcesById = async (
  megaplayId: string,
  referer = `${MEGAPLAY_ORIGIN}/`,
): Promise<string | null> => {
  const payload = await fetchMegaplaySourcesPayload(megaplayId, referer);
  return payload ? megaplaySourceFromPayload(payload) : null;
};

export const resolveMegaplayEmbedStream = async (
  embedUrl: string,
): Promise<{
  streamUrl: string;
  megaplayId: string;
  subtitles?: ScrapeSubtitle[];
} | null> => {
  const directId = extractNumericMegaplaySourceId(embedUrl);
  if (directId) {
    const payload = await fetchMegaplaySourcesPayload(directId);
    const streamUrl = payload ? megaplaySourceFromPayload(payload) : null;
    if (streamUrl) {
      return {
        streamUrl,
        megaplayId: directId,
        subtitles: mapMegaplaySubtitles(payload?.tracks),
      };
    }
  }

  const embedPage = await scrapeFetchText(embedUrl, {
    Referer: `${MEGAPLAY_ORIGIN}/`,
    Origin: MEGAPLAY_ORIGIN,
  });
  if (embedPage.status !== 200) {
    return null;
  }

  const pageId =
    embedPage.text.match(/data-id="(\d+)"/i)?.[1] ??
    embedPage.text.match(/data-realid="(\d+)"/i)?.[1] ??
    null;
  if (!pageId) {
    return null;
  }

  const payload = await fetchMegaplaySourcesPayload(pageId);
  const streamUrl = payload ? megaplaySourceFromPayload(payload) : null;
  if (!streamUrl) {
    return null;
  }

  return {
    streamUrl,
    megaplayId: pageId,
    subtitles: mapMegaplaySubtitles(payload?.tracks),
  };
};

const JUSTANIME_ORIGIN = "https://justanime.to";
const JUSTANIME_API = "https://core.justanime.to/api";

type JustAnimeSource = {
  url?: string;
  quality?: string;
  isM3U8?: boolean;
};

type JustAnimeMegaplayTrack = {
  sources?: JustAnimeSource[];
  headers?: { Referer?: string; Origin?: string };
};

type JustAnimeMegaplayResponse = {
  sub?: JustAnimeMegaplayTrack;
  dub?: JustAnimeMegaplayTrack;
};

const qualityRank = (label: string | undefined): number => {
  const normalized = (label ?? "").toLowerCase();
  if (normalized.includes("1080")) return 1080;
  if (normalized.includes("720")) return 720;
  if (normalized.includes("480")) return 480;
  if (normalized.includes("360")) return 360;
  if (normalized.includes("auto") || normalized.includes("master")) return 900;
  return 0;
};

const pickBestMegaplaySource = (
  sources: JustAnimeSource[] | undefined,
): JustAnimeSource | undefined => {
  const playable = (sources ?? []).filter(
    (source) => Boolean(source.url) && source.isM3U8 !== false,
  );
  if (playable.length === 0) {
    return undefined;
  }

  return [...playable].sort(
    (a, b) => qualityRank(b.quality) - qualityRank(a.quality),
  )[0];
};

export const resolveJustanimeMegaplayStream = async (input: {
  anilistId: number;
  episodeNumber: number;
  translationType?: "sub" | "dub";
}): Promise<{ streamUrl: string; referer: string } | null> => {
  const response = await scrapeFetch(
    `${JUSTANIME_API}/watch/${input.anilistId}/episode/${input.episodeNumber}/megaplay`,
    {
      headers: {
        Accept: "application/json",
        Origin: JUSTANIME_ORIGIN,
        Referer: `${JUSTANIME_ORIGIN}/`,
      },
    },
  );

  if (!response.ok) {
    await cancelResponseBody(response);
    return null;
  }

  const payload = (await response.json()) as JustAnimeMegaplayResponse;
  const track =
    input.translationType === "dub"
      ? (payload.dub ?? payload.sub)
      : (payload.sub ?? payload.dub);

  const best = pickBestMegaplaySource(track?.sources);
  if (!best?.url) {
    return null;
  }

  const streamUrl =
    megaplayPlaybackCandidateUrls(best.url)[0] ??
    wrapJustanimeMegaplayStreamUrl(best.url);

  return {
    streamUrl,
    referer: refererForJustanimeStreamUrl(
      streamUrl,
      track?.headers?.Referer,
      `${MEGAPLAY_ORIGIN}/`,
    ),
  };
};
