const POISONED_HLS_SEGMENT_HOSTS =
  /(?:^|\.)(?:ibyteimg\.com|tiktokcdn\.com|tiktokv\.com|muscdn\.com)$/i;

const POISONED_HLS_SEGMENT_PATH = /\/origin\/ad-site-i18n\//i;

const isPoisonedSegmentUrl = (url: string): boolean => {
  try {
    const parsed = new URL(url);
    return (
      POISONED_HLS_SEGMENT_HOSTS.test(parsed.hostname) ||
      POISONED_HLS_SEGMENT_PATH.test(parsed.pathname)
    );
  } catch {
    return false;
  }
};

const HEVC_CODEC = /hev1|hvc1|av01|dvh1/i;
const BROWSER_VIDEO_CODEC = /avc1|avc3|mp4v|vp09|vp9/i;

/**
 * True when every advertised video codec is HEVC or AV1.
 * Chrome's media element and hls.js reject those masters.
 */
export const isHevcOnlyHlsPlaylist = (body: string): boolean => {
  const codecs = [...body.matchAll(/CODECS="([^"]+)"/gi)].map(
    (match) => match[1] ?? "",
  );
  const videoCodecs = codecs.filter(
    (value) => HEVC_CODEC.test(value) || BROWSER_VIDEO_CODEC.test(value),
  );
  if (videoCodecs.length === 0) {
    return false;
  }
  return videoCodecs.every(
    (value) => HEVC_CODEC.test(value) && !BROWSER_VIDEO_CODEC.test(value),
  );
};

/** Upstream junk playlists that look like HLS but point at ads or placeholders. */
export const isPoisonedHlsPlaylistBody = (body: string): boolean => {
  if (!body.includes("#EXTM3U")) {
    return false;
  }

  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    if (/^https?:\/\//i.test(trimmed) && isPoisonedSegmentUrl(trimmed)) {
      return true;
    }
  }

  return false;
};
