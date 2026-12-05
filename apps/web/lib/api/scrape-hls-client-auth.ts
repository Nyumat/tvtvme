import type { HlsConfig } from "hls.js";

import {
  NYUMAT_CLIENT_HEADER,
  NYUMAT_CLIENT_VALUE,
} from "@/lib/api/request-guard";
import { toStreamOriginUrl } from "@/lib/stream-origin";

const INTERNAL_PLAYBACK_PREFIXES = [
  "/api/scrape/play/",
  "/api/live/play/",
  "/api/direct/media",
  "/api/direct/transcode/",
] as const;

const isInternalPlaybackPath = (pathname: string): boolean =>
  INTERNAL_PLAYBACK_PREFIXES.some((prefix) => pathname.startsWith(prefix));

const isInternalPlaybackUrl = (url: string): boolean => {
  if (INTERNAL_PLAYBACK_PREFIXES.some((prefix) => url.startsWith(prefix))) {
    return true;
  }

  try {
    return isInternalPlaybackPath(
      new URL(url, "http://local.invalid").pathname,
    );
  } catch {
    return false;
  }
};

const resolvePlaybackRequestUrl = (url: string): string => {
  if (url.startsWith("http://") || url.startsWith("https://")) {
    return toStreamOriginUrl(url);
  }

  if (typeof window !== "undefined") {
    return toStreamOriginUrl(new URL(url, window.location.href).toString());
  }

  return url;
};

export const mergeScrapeHlsClientAuthConfig = (
  baseConfig: Partial<HlsConfig>,
): Partial<HlsConfig> => {
  const baseFetchSetup = baseConfig.fetchSetup;

  return {
    ...baseConfig,
    fetchSetup: (context, initParams) => {
      const request = baseFetchSetup
        ? baseFetchSetup(context, initParams)
        : new Request(resolvePlaybackRequestUrl(context.url), initParams);

      const resolvedUrl =
        request instanceof Request ? request.url : String(request);

      if (!isInternalPlaybackUrl(resolvedUrl)) {
        return request;
      }

      const headers = new Headers(
        request instanceof Request ? request.headers : initParams.headers,
      );
      if (!headers.has(NYUMAT_CLIENT_HEADER)) {
        headers.set(NYUMAT_CLIENT_HEADER, NYUMAT_CLIENT_VALUE);
      }

      return new Request(resolvedUrl, {
        ...(request instanceof Request ? {} : initParams),
        headers,
        method: request instanceof Request ? request.method : initParams.method,
      });
    },
  };
};
