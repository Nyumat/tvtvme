import { fetchMalIdByAnilist } from "../anilist-meta";
import { preferredAudioLangForTranslation } from "../audio-preference";
import type { AnimeScrapeInput, AnimeScrapeResult } from "../types";
import { cancelResponseBody, scrapeFetch } from "../../fetch";
import type { StreamKind } from "../../stream-url-patterns";

/** `/hls3/uq` on animetvplus.xyz is an SPA 404. Edge serves the playlist. */
const ANIMETVPLUS_ORIGIN = "https://animetvplus.xyz";
const ANIMETVPLUS_EDGE_ORIGIN = "https://edge.animetvplus.xyz";
const providerId = "animetvplus" as const;
const streamKind: StreamKind = "hls";

const audioTrackFor = (
  translationType: AnimeScrapeInput["translationType"],
): "sub" | "dub" => (translationType === "dub" ? "dub" : "sub");

const playlistUrlFor = (
  malId: number,
  episodeNumber: number,
  audio: "sub" | "dub",
): string =>
  `${ANIMETVPLUS_EDGE_ORIGIN}/v/${malId}/${episodeNumber}/${audio}.m3u8`;

export async function scrapeAnimetvplus(
  input: AnimeScrapeInput,
): Promise<AnimeScrapeResult> {
  const malId = await fetchMalIdByAnilist(input.anilistId);
  if (malId == null) {
    return { ok: false, providerId, error: "AniList MAL id lookup failed" };
  }

  if (!Number.isInteger(input.episodeNumber) || input.episodeNumber < 1) {
    return { ok: false, providerId, error: "Invalid episode number" };
  }

  const referer = `${ANIMETVPLUS_ORIGIN}/`;
  const streamUrl = playlistUrlFor(
    malId,
    input.episodeNumber,
    audioTrackFor(input.translationType),
  );

  try {
    const response = await scrapeFetch(streamUrl, {
      headers: {
        Accept: "application/vnd.apple.mpegurl,application/x-mpegURL,*/*",
        Referer: referer,
      },
      signal: input.signal,
    });

    if (response.status !== 200) {
      await cancelResponseBody(response);
      return {
        ok: false,
        providerId,
        unavailable: response.status === 404,
        error: `animeTVplus playlist failed (${response.status})`,
      };
    }

    const body = await response.text();
    if (!body.includes("#EXTM3U")) {
      return {
        ok: false,
        providerId,
        error: "animeTVplus playlist was not HLS",
      };
    }

    return {
      ok: true,
      providerId,
      streamUrl,
      streamKind,
      referer,
      preferredAudioLang: preferredAudioLangForTranslation(
        input.translationType,
      ),
    };
  } catch (error) {
    return {
      ok: false,
      providerId,
      error:
        error instanceof Error ? error.message : "animeTVplus scrape failed",
    };
  }
}
