import { collapseVidrockSameAssetVersions } from "@/lib/scrape/vidrock-media-key";
import { pickSpokenAudioVersions, spokenLanguageCode } from "../spoken-audio";

export const isPackedHlsPagerUrl = (url: string): boolean => {
  try {
    const path = new URL(url).pathname;
    return /\/file3\//i.test(path) || /\/page-\d+\.html$/i.test(path);
  } catch {
    return /\/file3\//i.test(url) || /\/page-\d+\.html/i.test(url);
  }
};

const PACKED_PAGER_SCORE_PENALTY = 40;

export type VidrockScoredSource = {
  name: string;
  type: "hls" | "mp4" | "unknown";
  url: string;
  language?: string | null;
};

/** Spoken-language default. VidRock always starts here when that file exists. */
export const VIDROCK_DEFAULT_LANGUAGE = "en";

/** VidRock labels each server with a spoken language. Unknown labels stay out of the menu. */
export const vidrockLanguageCode = spokenLanguageCode;

/** `/720/` style paths advertise a rendition when the probe has not measured one. */
export const vidrockPathHeight = (url: string): number => {
  const match = url.match(/\/(\d{3,4})\//);
  const height = match ? Number(match[1]) : 0;
  return height >= 144 && height <= 4320 ? height : 0;
};

/**
 * One playable file per spoken language. The probed winner replaces its
 * language's URL so the menu starts on the stream that already played.
 */
export const pickVidrockAudioVersions = (
  sources: readonly VidrockScoredSource[],
  selected: { language?: string | null; streamUrl: string } | null,
) =>
  collapseVidrockSameAssetVersions(
    pickSpokenAudioVersions(
      sources.map((source) => ({
        language: source.language,
        url: source.url,
        rank:
          vidrockPathHeight(source.url) * 1_000 + scoreVidrockSource(source),
      })),
      { language: selected?.language, url: selected?.streamUrl },
    ),
  );

export const scoreVidrockSource = (source: VidrockScoredSource): number => {
  const penalty = isPackedHlsPagerUrl(source.url)
    ? PACKED_PAGER_SCORE_PENALTY
    : 0;

  if (source.type === "hls") {
    if (/orion/i.test(source.name)) return 100 - penalty;
    if (/luna/i.test(source.name)) return 90 - penalty;
    return 80 - penalty;
  }
  if (source.type === "mp4") {
    if (/astra/i.test(source.name)) return 50 - penalty;
    if (/atlas/i.test(source.name)) return 40 - penalty;
    return 30 - penalty;
  }
  return 0;
};

/** 1080p, including cropped encodes such as 1072p. */
export const VIDROCK_GOOD_ENOUGH_HEIGHT = 1026;

/**
 * Measured height outranks server-name priority. A verified 720p file beats
 * an unlabeled Orion slot; two equal heights fall back to that priority.
 */
export const scoreVidrockCandidate = (input: {
  height: number;
  priority: number;
}): number => Math.max(0, input.height) * 1_000 + input.priority;

export const vidrockCandidateIsGoodEnough = (height: number): boolean =>
  height >= VIDROCK_GOOD_ENOUGH_HEIGHT;
