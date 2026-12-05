import { pickMoviTrackPrefs, pickMuxedAudioTrackId } from "@tvtvme/playback";

import type { PlaybackProgressKey } from "@/lib/playback/progress-storage";
import { englishTrackScore } from "@/lib/playback/track-matching";
import { buildScrapeSubtitleTracks } from "@/lib/scrape/player-sources";
import type { ScrapeSubtitle } from "@/lib/scrape/types";

export type MoviAudioPreferenceTarget = {
  getAudioTracks?: () => Array<{
    id: number;
    language?: string | null;
    label?: string | null;
  }>;
  selectAudioTrack?: (trackId: number) => boolean;
  getAudioLangs?: () => Array<{ lang: string; label: string }>;
  getSubtitleLangs?: () => Array<{ lang: string; label: string }>;
  selectAudioLang?: (lang: string) => boolean;
};

/** `waiting` means the demuxer has not published audio yet. */
export type MoviAudioPreferenceResult = "applied" | "waiting" | "settled";

/**
 * Prefer muxed MKV audio. `getAudioLangs()` only sees external sidecars,
 * so a raw file's Español default never moves unless we select by track id.
 */
export function applyPreferredMoviTracks(
  player: MoviAudioPreferenceTarget,
  preferredAudioLang?: string | null,
): MoviAudioPreferenceResult {
  const muxed = player.getAudioTracks?.() ?? [];
  const external = player.getAudioLangs?.() ?? [];
  if (muxed.length === 0 && external.length === 0) {
    return "waiting";
  }

  const muxedId = pickMuxedAudioTrackId(muxed, preferredAudioLang);
  if (muxedId != null && player.selectAudioTrack?.(muxedId)) {
    return "applied";
  }

  const prefs = pickMoviTrackPrefs(
    external,
    player.getSubtitleLangs?.() ?? [],
    preferredAudioLang,
  );
  if (prefs.audioLang && player.selectAudioLang?.(prefs.audioLang)) {
    return "applied";
  }

  return "settled";
}

export function muxedSubtitlesIncludeEnglish(
  tracks: ReadonlyArray<{
    language?: string | null;
    label?: string | null;
  }>,
): boolean {
  return tracks.some(
    (track) =>
      englishTrackScore({
        language: track.language,
        label: track.label,
        lang: track.language,
      }) > 0,
  );
}

export function directEnglishCatalogBody(
  key: Pick<
    PlaybackProgressKey,
    "mediaType" | "contentId" | "tmdbId" | "seasonNumber" | "episodeNumber"
  >,
): Record<string, unknown> | null {
  const tmdbId = key.tmdbId ?? key.contentId;
  if (!Number.isInteger(tmdbId) || tmdbId <= 0) {
    return null;
  }

  const body: Record<string, unknown> = {
    mediaType: key.mediaType,
    tmdbId,
  };
  if (key.mediaType !== "tv") {
    return body;
  }
  if (typeof key.seasonNumber === "number" && key.seasonNumber > 0) {
    body.seasonNumber = key.seasonNumber;
  }
  if (typeof key.episodeNumber === "number" && key.episodeNumber > 0) {
    body.episodeNumber = key.episodeNumber;
  }
  return body;
}

export function englishCatalogPlayerSubtitles(
  subtitles: readonly ScrapeSubtitle[],
): Array<{
  id: string;
  src: string;
  lang: string;
  label: string;
  format?: string;
}> {
  const english = subtitles.filter((track) => englishTrackScore(track) > 0);
  return buildScrapeSubtitleTracks(english, undefined).map((track) => ({
    id: track.id,
    src: track.src,
    lang: track.lang,
    label: track.label,
    format: track.type,
  }));
}
