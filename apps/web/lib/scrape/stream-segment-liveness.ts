import { anyAbortSignal } from "@/lib/scrape/abort";
import { decodeObfuscatedHlsBody } from "@/lib/scrape/hls-body";
import { scrapeFetch } from "@/lib/scrape/fetch";

export const STREAM_SEGMENT_LIVENESS_TIMEOUT_MS = 12_000;

const SEGMENT_URL_PATTERN = /\.(ts|m4s|mp4|aac|mp3)(?:[?#]|$)/i;
const PLAYLIST_URL_PATTERN = /\.m3u8(?:[?#]|$)/i;
const PROGRESSIVE_URL_PATTERN = /\.(mp4|mkv|webm|avi)(?:[?#]|$)/i;

const resolveMediaSegmentUrl = async (
  streamUrl: string,
  referer: string | undefined,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<string | null> => {
  const headers: Record<string, string> = referer ? { Referer: referer } : {};
  const looksLikePlaylist =
    PLAYLIST_URL_PATTERN.test(streamUrl) ||
    (!PROGRESSIVE_URL_PATTERN.test(streamUrl) &&
      !streamUrl.includes("/api/media"));

  if (!looksLikePlaylist) {
    return streamUrl;
  }

  const playlistRes = await scrapeFetch(streamUrl, {
    headers,
    signal,
    timeoutMs,
    retryAttempts: 1,
  });
  if (!playlistRes.ok) {
    return null;
  }

  const body = decodeObfuscatedHlsBody(await playlistRes.text());
  if (!body.includes("#EXTM3U")) {
    return null;
  }

  const lines = body
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));

  const variant = lines.find((line) => PLAYLIST_URL_PATTERN.test(line));
  if (variant) {
    const variantUrl = new URL(variant, streamUrl).toString();
    const variantRes = await scrapeFetch(variantUrl, {
      headers,
      signal,
      timeoutMs,
      retryAttempts: 1,
    });
    if (!variantRes.ok) {
      return null;
    }
    const variantBody = decodeObfuscatedHlsBody(await variantRes.text());
    const variantLines = variantBody
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"));
    const first =
      variantLines.find((line) => SEGMENT_URL_PATTERN.test(line)) ??
      variantLines[0] ??
      null;
    return first ? new URL(first, variantUrl).toString() : null;
  }

  const first =
    lines.find((line) => SEGMENT_URL_PATTERN.test(line)) ?? lines[0] ?? null;
  return first ? new URL(first, streamUrl).toString() : null;
};

/**
 * Downloads the first real media segment end-to-end. Playlist peeks alone are
 * not enough — Direct transcodes can list segments that never deliver bytes.
 */
export async function probeStreamSegmentLiveness(
  streamUrl: string,
  referer?: string,
  options?: { signal?: AbortSignal; timeoutMs?: number },
): Promise<boolean> {
  const timeoutMs = options?.timeoutMs ?? STREAM_SEGMENT_LIVENESS_TIMEOUT_MS;
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), timeoutMs);
  const signal = anyAbortSignal(
    options?.signal ?? new AbortController().signal,
    timeout.signal,
  );

  try {
    const mediaUrl = await resolveMediaSegmentUrl(
      streamUrl,
      referer,
      signal,
      timeoutMs,
    );
    if (!mediaUrl) {
      return false;
    }

    const headers: Record<string, string> = referer ? { Referer: referer } : {};
    const segRes = await scrapeFetch(mediaUrl, {
      headers,
      signal,
      timeoutMs,
      retryAttempts: 1,
    });
    if (!segRes.ok) {
      return false;
    }
    const bytes = (await segRes.arrayBuffer()).byteLength;
    return bytes > 0;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
