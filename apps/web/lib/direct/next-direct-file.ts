import type { DirectPlaybackMode } from "@tvtvme/playback";

/**
 * Play order for one Direct scrape result. The first URL is the file that
 * won. Its transcode fallback stays an engine of that file, not a new file.
 * Later URLs are the other Direct files.
 */
export function directPlaybackFileQueue(
  mediaUrl: string,
  fallbackUrl: string | undefined,
  qualities: readonly { url?: string }[] | undefined,
): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  const push = (url: string | undefined, allowFallback: boolean) => {
    const trimmed = url?.trim();
    if (!trimmed || seen.has(trimmed)) return;
    if (!allowFallback && fallbackUrl && trimmed === fallbackUrl) return;
    seen.add(trimmed);
    urls.push(trimmed);
  };

  push(mediaUrl, true);
  for (const quality of qualities ?? []) {
    push(quality.url, false);
  }
  return urls;
}

/** A later Direct file is already a playlist when its URL says so. */
export function directFilePlaybackMode(
  url: string,
  primaryPlayback: DirectPlaybackMode,
  isPrimary: boolean,
): DirectPlaybackMode {
  if (isPrimary) return primaryPlayback;
  if (url.includes("/transcode/") || /\.m3u8(?:$|\?)/i.test(url)) {
    return "hls";
  }
  return "extended";
}
