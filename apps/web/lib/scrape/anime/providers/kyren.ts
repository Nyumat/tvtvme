import { preferredAudioLangForTranslation } from "../audio-preference";
import { isPlayableHlsStream } from "../hls-sanity";
import { spokenLanguageCode } from "../../spoken-audio";
import type { AnimeScrapeInput, AnimeScrapeResult } from "../types";
import type { ScrapeQuality, ScrapeSubtitle } from "../../types";
import { cancelResponseBody, scrapeFetch } from "../../fetch";
import type { MegaplayPlaybackRefresh } from "../../megaplay-constants";
import {
  MEGAPLAY_ORIGIN,
  resolveMegaplayEmbedStream,
  rewriteMegaplayMirrorStreamUrl,
} from "../../megaplay-sources";

const KYREN_ORIGIN = "https://kyren.moe";

/** Kyren stream servers — raze (megaplay) replaces neon (vidnest-direct, upstream 403). */
export const KYREN_SERVERS_SUB = ["viper", "kayo", "raze", "jett"] as const;
export const KYREN_SERVERS_DUB = ["kayo", "raze", "viper", "jett"] as const;

type KyrenInfo = {
  idMal?: number;
  title?: string;
  titleEnglish?: string;
  titleRomaji?: string;
  seasonYear?: number;
  episodes?: number;
};

type KyrenSource = {
  provider?: string;
  url?: string;
  language?: string;
  type?: string;
  quality?: string;
  isDub?: boolean;
};

type KyrenStreamResponse = {
  ok?: boolean;
  sources?: KyrenSource[];
  subtitles?: Array<{ url?: string; lang?: string; label?: string }>;
  error?: string;
};

const qualityRank = (label: string | undefined): number => {
  const normalized = (label ?? "").toLowerCase();
  if (normalized.includes("1080")) return 1080;
  if (normalized.includes("720")) return 720;
  if (normalized.includes("480")) return 480;
  if (normalized.includes("360")) return 360;
  return 0;
};

const preferredKyrenSpokenLanguage = (
  translationType: AnimeScrapeInput["translationType"],
): "en" | "ja" | null => {
  if (translationType === "dub") return "en";
  if (translationType === "sub") return "ja";
  return null;
};

/** Quality order, with the requested spoken language first when it is labeled. */
export const rankKyrenSources = (
  sources: KyrenSource[],
  translationType?: AnimeScrapeInput["translationType"],
): KyrenSource[] => {
  const byQuality = [...sources].sort(
    (a, b) => qualityRank(b.quality) - qualityRank(a.quality),
  );
  const preferred = preferredKyrenSpokenLanguage(translationType);
  if (!preferred) return byQuality;

  const matches = byQuality.filter(
    (source) => spokenLanguageCode(source.language) === preferred,
  );
  // Unlabeled lists, and dubs with no English, stay in quality order.
  if (matches.length === 0) return byQuality;

  const rest = byQuality.filter(
    (source) => spokenLanguageCode(source.language) !== preferred,
  );
  return [...matches, ...rest];
};

const kyrenPlayerReferer = (
  idMal: number | undefined,
  episodeNumber: number,
): string =>
  typeof idMal === "number" && idMal > 0
    ? `${KYREN_ORIGIN}/player/${idMal}?ep=${episodeNumber}`
    : `${KYREN_ORIGIN}/`;

const kyrenHeaders = (referer: string) => ({
  Accept: "application/json",
  Origin: KYREN_ORIGIN,
  Referer: referer,
});

const resolveKyrenPlayableSource = async (
  source: KyrenSource,
  kyrenReferer: string,
): Promise<{
  streamUrl: string;
  referer: string;
  playbackRefresh?: MegaplayPlaybackRefresh;
} | null> => {
  const url = source.url?.trim();
  if (!url) {
    return null;
  }

  if (/api\.kyren\.moe\/v1\/hls\//i.test(url)) {
    return { streamUrl: url, referer: kyrenReferer };
  }

  if (/megaplay\.buzz/i.test(url) || source.provider === "megaplay") {
    const resolved = await resolveMegaplayEmbedStream(url);
    if (!resolved) {
      return null;
    }

    const streamUrl = rewriteMegaplayMirrorStreamUrl(resolved.streamUrl);
    const megaplayReferer = `${MEGAPLAY_ORIGIN}/`;
    return {
      streamUrl,
      referer: megaplayReferer,
      playbackRefresh: {
        providerId: "megaplay",
        referer: megaplayReferer,
        seedStreamUrl: streamUrl,
        megaplayId: resolved.megaplayId,
      },
    };
  }

  const rewritten = rewriteMegaplayMirrorStreamUrl(url);
  if (rewritten !== url || /cdn\.watching\.onl/i.test(url)) {
    return { streamUrl: rewritten, referer: `${MEGAPLAY_ORIGIN}/` };
  }

  return null;
};

const resolveAnimeInfo = async (
  anilistId: number,
  referer: string,
  signal?: AbortSignal,
): Promise<KyrenInfo | null> => {
  const response = await scrapeFetch(
    `${KYREN_ORIGIN}/api/anime/info/${anilistId}`,
    { headers: kyrenHeaders(referer), signal },
  );

  if (!response.ok) {
    await cancelResponseBody(response);
    return null;
  }

  return (await response.json()) as KyrenInfo;
};

const resolveStreamTitle = (info: KyrenInfo | null, query?: string): string =>
  query?.trim() ||
  info?.titleEnglish?.trim() ||
  info?.title?.trim() ||
  info?.titleRomaji?.trim() ||
  "anime";

const mapSubtitles = (
  subtitles: KyrenStreamResponse["subtitles"],
): ScrapeSubtitle[] | undefined => {
  const mapped = (subtitles ?? [])
    .filter((track) => Boolean(track.url))
    .map((track) => ({
      lang: track.label ?? track.lang ?? "Unknown",
      url: track.url!,
      format: "vtt" as const,
    }));

  return mapped.length > 0 ? mapped : undefined;
};

export async function scrapeKyren(
  input: AnimeScrapeInput,
): Promise<AnimeScrapeResult> {
  const providerId = "kyren" as const;
  const lang = input.translationType === "dub" ? "dub" : "sub";
  const servers = lang === "dub" ? KYREN_SERVERS_DUB : KYREN_SERVERS_SUB;

  try {
    const info = await resolveAnimeInfo(
      input.anilistId,
      `${KYREN_ORIGIN}/`,
      input.signal,
    );
    const title = resolveStreamTitle(info, input.query);
    const playerReferer = kyrenPlayerReferer(info?.idMal, input.episodeNumber);
    let lastError = "Kyren returned no sources";

    for (const server of servers) {
      input.signal?.throwIfAborted();
      const params = new URLSearchParams({ lang, title, server });
      if (typeof info?.seasonYear === "number" && info.seasonYear > 0) {
        params.set("year", String(info.seasonYear));
      }
      if (typeof info?.episodes === "number" && info.episodes > 0) {
        params.set("episodes", String(info.episodes));
      }

      const response = await scrapeFetch(
        `${KYREN_ORIGIN}/api/stream/${input.anilistId}/${input.episodeNumber}?${params.toString()}`,
        {
          headers: kyrenHeaders(playerReferer),
          signal: input.signal,
        },
      );

      if (!response.ok) {
        await cancelResponseBody(response);
        lastError = `Kyren stream failed (${response.status})`;
        continue;
      }

      const payload = (await response.json()) as KyrenStreamResponse;
      const sources = (payload.sources ?? []).filter((source) =>
        Boolean(source.url),
      );
      if (sources.length === 0) {
        lastError = payload.error ?? "Kyren returned no sources";
        continue;
      }

      const ranked = rankKyrenSources(sources, input.translationType);

      for (const source of ranked) {
        const playable = await resolveKyrenPlayableSource(
          source,
          playerReferer,
        );
        if (!playable) {
          continue;
        }

        if (
          !(await isPlayableHlsStream(
            playable.streamUrl,
            playable.referer,
            input.signal,
          ))
        ) {
          lastError = "Kyren stream URL failed validation";
          continue;
        }

        const qualities: ScrapeQuality[] = (
          await Promise.all(
            ranked
              .filter((candidate) => candidate.url !== source.url)
              .map(async (candidate) => {
                const resolved = await resolveKyrenPlayableSource(
                  candidate,
                  playerReferer,
                );
                if (!resolved) {
                  return null;
                }

                return {
                  label: candidate.quality ?? candidate.provider ?? "auto",
                  url: resolved.streamUrl,
                  referer: resolved.referer,
                } satisfies ScrapeQuality;
              }),
          )
        ).filter((quality) => quality !== null);

        return {
          ok: true,
          providerId,
          validated: true,
          streamUrl: playable.streamUrl,
          streamKind: "hls",
          referer: playable.referer,
          playbackRefresh: playable.playbackRefresh,
          subtitles: mapSubtitles(payload.subtitles),
          qualities: qualities.length > 0 ? qualities : undefined,
          preferredAudioLang: preferredAudioLangForTranslation(
            input.translationType,
          ),
        };
      }

      lastError = payload.error ?? "Kyren returned no playable sources";
    }

    return {
      ok: false,
      providerId,
      error: lastError,
    };
  } catch (error) {
    return {
      ok: false,
      providerId,
      error: error instanceof Error ? error.message : "Kyren scrape failed",
    };
  }
}
