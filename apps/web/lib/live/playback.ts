import {
  getOpenStreamPlaybackConfig,
  isAllowedOpenStreamHost,
  isAllowedOpenStreamUrl,
  registerOpenStreamUrl,
} from "@/lib/live/open-stream-registry";

const DEFAULT_OPEN_STREAM_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const MAX_ENCODED_URL_LENGTH = 16_384;

export const isAllowedLiveStreamUrl = (value: string) =>
  isAllowedOpenStreamUrl(value);

export const encodeLiveStreamUrl = (url: string) =>
  Buffer.from(url, "utf8").toString("base64url");

export const decodeLiveStreamToken = (token: string) => {
  if (!token || token.length > MAX_ENCODED_URL_LENGTH) {
    return null;
  }

  try {
    const decoded = Buffer.from(token, "base64url").toString("utf8");
    return isAllowedLiveStreamUrl(decoded) ? decoded : null;
  } catch {
    return null;
  }
};

const suffixForUrl = (url: string) => {
  if (/\.m3u8(?:[?#].*)?$/i.test(url)) {
    return "asset.m3u8";
  }

  if (/\.ts(?:[?#].*)?$/i.test(url)) {
    return "segment.ts";
  }

  return "asset";
};

export const buildLivePlayUrl = (upstreamUrl: string) =>
  `/api/live/play/${encodeLiveStreamUrl(upstreamUrl)}/${suffixForUrl(upstreamUrl)}`;

const STREAM_ASSET = /\.(?:m3u8|ts|key|m4s|mp4|vtt)(?:[?#].*|$)/i;

const playbackConfigFor = (url: string) =>
  getOpenStreamPlaybackConfig(url) ?? {};

export const allowLiveStreamRedirect = (
  sourceUrl: string,
  finalUrl: string,
) => {
  if (!finalUrl || finalUrl === sourceUrl) {
    return;
  }

  let parsed: URL;

  try {
    parsed = new URL(finalUrl);
  } catch {
    return;
  }

  if (parsed.protocol !== "https:") {
    return;
  }

  registerOpenStreamUrl(parsed.toString(), playbackConfigFor(sourceUrl));
};

export const registerReachedLiveAssets = (
  content: string,
  manifestUrl: string,
  sourceUrl = manifestUrl,
) => {
  const config = playbackConfigFor(sourceUrl);
  const register = (value: string) => {
    try {
      const resolved = new URL(value, manifestUrl);

      if (resolved.protocol !== "https:") {
        return;
      }

      const target = `${resolved.pathname}${resolved.search}`;

      if (!STREAM_ASSET.test(target) || /beacon/i.test(resolved.toString())) {
        return;
      }

      registerOpenStreamUrl(resolved.toString(), config);
    } catch {
      void 0;
    }
  };

  register(manifestUrl);

  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();

    if (!trimmed) {
      continue;
    }

    if (trimmed.startsWith("#")) {
      for (const match of trimmed.matchAll(/URI="([^"]+)"/g)) {
        if (match[1]) {
          register(match[1]);
        }
      }
      continue;
    }

    register(trimmed);
  }
};

const resolvePlaylistLine = (line: string, manifestUrl: string) => {
  const trimmed = line.trim();

  if (!trimmed || trimmed.startsWith("#")) {
    return null;
  }

  try {
    return new URL(trimmed, manifestUrl).toString();
  } catch {
    return null;
  }
};

const isBeaconUri = (line: string) => {
  const trimmed = line.trim();
  return (
    Boolean(trimmed) && !trimmed.startsWith("#") && /beacon/i.test(trimmed)
  );
};

export const stripBeaconEntries = (content: string) => {
  const kept: string[] = [];

  for (const line of content.split(/\r?\n/)) {
    if (!isBeaconUri(line)) {
      kept.push(line);
      continue;
    }

    const previous = kept.at(-1);

    if (previous?.includes("#EXTINF")) {
      kept.pop();
    }
  }

  return kept.join("\n");
};

export const rewriteLivePlaylist = (content: string, manifestUrl: string) =>
  stripBeaconEntries(content)
    .split(/\r?\n/)
    .map((line) => {
      if (line.trim().startsWith("#")) {
        return line.replace(/URI="([^"]+)"/g, (attribute, uri: string) => {
          try {
            const resolved = new URL(uri, manifestUrl).toString();
            return isAllowedLiveStreamUrl(resolved)
              ? `URI="${buildLivePlayUrl(resolved)}"`
              : attribute;
          } catch {
            return attribute;
          }
        });
      }
      const resolved = resolvePlaylistLine(line, manifestUrl);

      if (!resolved || !isAllowedLiveStreamUrl(resolved)) {
        return line;
      }

      return buildLivePlayUrl(resolved);
    })
    .join("\n");

export const liveUpstreamHeaders = (
  upstreamUrl: string,
  rangeHeader: string | null,
) => {
  const openConfig = getOpenStreamPlaybackConfig(upstreamUrl);
  const headers: Record<string, string> = {};

  if (openConfig) {
    headers["User-Agent"] =
      openConfig.userAgent ?? DEFAULT_OPEN_STREAM_USER_AGENT;

    if (openConfig.referer) {
      headers.Referer = openConfig.referer;
    }
  } else {
    try {
      if (isAllowedOpenStreamHost(new URL(upstreamUrl).hostname)) {
        headers["User-Agent"] = DEFAULT_OPEN_STREAM_USER_AGENT;
      }
    } catch {
      void 0;
    }
  }

  if (rangeHeader) {
    headers.Range = rangeHeader;
  }

  return headers;
};
