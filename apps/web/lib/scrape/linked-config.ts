import { isScrapePlayProxyUrl } from "./playback";
import type {
  ScrapeAudioVersion,
  ScrapeQuality,
  ScrapeSubtitle,
} from "./types";

const NON_CAPTION_TRACK_PATTERN =
  /\b(?:chapters|storyboard|thumbnails?|sprites?)\b/i;

/** Softsubs only. Sprite previews and chapter files are not caption tracks. */
export const isSoftSubtitleTrack = (track: {
  kind?: string;
  url?: string;
  file?: string;
}): boolean => {
  const kind = track.kind?.trim().toLowerCase();
  if (kind && kind !== "subtitles" && kind !== "captions") {
    return false;
  }

  const url = track.url ?? track.file ?? "";
  return url.length > 0 && !NON_CAPTION_TRACK_PATTERN.test(url);
};

const isKeepableSubtitleUrl = (url: string): boolean =>
  url.startsWith("http://") ||
  url.startsWith("https://") ||
  isScrapePlayProxyUrl(url);

/** Prefer audio-version softsubs, then per-quality, then top-level. */
export const resolveActiveSubtitles = (input: {
  topLevel?: ScrapeSubtitle[];
  qualities?: ScrapeQuality[];
  qualityIndex?: number;
  audioVersions?: ScrapeAudioVersion[];
  audioLang?: string;
}): ScrapeSubtitle[] => {
  if (input.audioVersions?.length && input.audioLang) {
    const audio = input.audioVersions.find(
      (version) => version.lang === input.audioLang,
    );
    if (audio?.subtitles?.length) {
      return audio.subtitles;
    }
  }

  if (
    input.qualities?.length &&
    typeof input.qualityIndex === "number" &&
    input.qualityIndex >= 0
  ) {
    const quality = input.qualities[input.qualityIndex];
    if (quality?.subtitles?.length) {
      return quality.subtitles;
    }
  }

  return input.topLevel ?? [];
};

export const attachSubtitlesToQualities = (
  qualities: ScrapeQuality[] | undefined,
  subtitles: ScrapeSubtitle[] | undefined,
): ScrapeQuality[] | undefined => {
  if (!qualities?.length || !subtitles?.length) {
    return qualities;
  }

  return qualities.map((quality) =>
    quality.subtitles?.length
      ? quality
      : {
          ...quality,
          subtitles,
        },
  );
};

export const dedupeSubtitles = (
  subtitles: ScrapeSubtitle[],
): ScrapeSubtitle[] => {
  const seen = new Set<string>();
  const result: ScrapeSubtitle[] = [];

  for (const track of subtitles) {
    const key = JSON.stringify([
      track.lang.trim().toLowerCase(),
      track.url,
      track.referer ?? "",
      track.source ?? "",
    ]);
    if (seen.has(key) || !isKeepableSubtitleUrl(track.url)) {
      continue;
    }
    seen.add(key);
    result.push(track);
  }

  return result;
};
