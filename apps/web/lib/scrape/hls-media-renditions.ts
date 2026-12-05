const HLS_MEDIA_LINE = /#EXT-X-MEDIA:([^\n]+)/gi;
const HLS_STREAM_INF_LINE = /#EXT-X-STREAM-INF:([^\n]+)/gi;
const HLS_RESOLUTION_ATTR = /RESOLUTION=\d+x(\d{3,4})/i;

const readMediaAttribute = (
  attrs: string,
  name: string,
): string | undefined => {
  const quoted = new RegExp(`(?:^|,)\\s*${name}="([^"]*)"`, "i").exec(attrs);
  if (quoted?.[1]) {
    return quoted[1].trim();
  }

  const bare = new RegExp(`(?:^|,)\\s*${name}=([^,\\s]+)`, "i").exec(attrs);
  return bare?.[1]?.trim();
};

export const countHlsMediaRenditions = (
  body: string,
  mediaType: "AUDIO" | "SUBTITLES",
): number => {
  const keys = new Set<string>();

  for (const match of body.matchAll(HLS_MEDIA_LINE)) {
    const attrs = match[1] ?? "";
    const type = readMediaAttribute(attrs, "TYPE")?.toUpperCase();
    if (type !== mediaType) {
      continue;
    }

    const key = (
      readMediaAttribute(attrs, "LANGUAGE") ??
      readMediaAttribute(attrs, "NAME") ??
      readMediaAttribute(attrs, "URI") ??
      attrs
    )
      .trim()
      .toLowerCase();

    if (key) {
      keys.add(key);
    }
  }

  return keys.size;
};

/**
 * Highest video rendition height advertised by an HLS master playlist.
 * Returns 0 when the playlist is a media playlist or carries no RESOLUTION.
 */
export const maxHlsVideoHeight = (body: string): number => {
  let maxHeight = 0;

  for (const match of body.matchAll(HLS_STREAM_INF_LINE)) {
    const resolution = HLS_RESOLUTION_ATTR.exec(match[1] ?? "");
    if (!resolution?.[1]) {
      continue;
    }
    const height = Number.parseInt(resolution[1], 10);
    if (Number.isFinite(height) && height > maxHeight) {
      maxHeight = height;
    }
  }

  return maxHeight;
};
