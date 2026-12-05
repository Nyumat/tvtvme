/**
 * Stream split: long-lived playback proxies and stream-discovery SSE are served
 * from a dedicated host (NEXT_PUBLIC_STREAM_ORIGIN, e.g. https://stream.tvtvme.com)
 * that is NOT behind the HTML CDN. When the variable is unset every helper here is
 * a no-op, so same-origin behaviour is unchanged.
 *
 * CORS for the stream host is answered by nginx (scripts/nginx-tvtvme-edge.conf.staged).
 * `/api/direct/session` stays on the page origin: it is Cap-protected and relies on
 * host-only cookies that the stream host never receives.
 */

const STREAM_PATH_PREFIXES = [
  "/api/scrape/play/",
  "/api/live/play/",
  "/api/direct/",
] as const;

const SAME_ORIGIN_ONLY_PATHS = ["/api/direct/session"] as const;

const normalizeOrigin = (value: string | undefined): string => {
  const trimmed = (value ?? "").trim().replace(/\/+$/, "");
  if (!trimmed) {
    return "";
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return "";
    }
    return parsed.origin;
  } catch {
    return "";
  }
};

/** Inlined at build time (NEXT_PUBLIC_*). Empty string = feature off. */
export const STREAM_ORIGIN = normalizeOrigin(
  process.env.NEXT_PUBLIC_STREAM_ORIGIN,
);

export const isStreamOriginPath = (pathname: string): boolean =>
  STREAM_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix)) &&
  !SAME_ORIGIN_ONLY_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );

const pageOrigin = (): string | null =>
  typeof window === "undefined" ? null : window.location.origin;

/** True when `url` already points at the configured stream origin. */
export const isStreamOriginUrl = (url: string): boolean => {
  if (!STREAM_ORIGIN) {
    return false;
  }
  try {
    return new URL(url).origin === STREAM_ORIGIN;
  } catch {
    return false;
  }
};

/**
 * Rewrites a same-origin playback/SSE URL (relative `/api/...` or absolute on the
 * page origin) to the stream origin. Anything else is returned unchanged.
 */
export const toStreamOriginUrl = (url: string): string => {
  if (!STREAM_ORIGIN || !url) {
    return url;
  }

  if (url.startsWith("/") && !url.startsWith("//")) {
    const pathname = url.split(/[?#]/, 1)[0] ?? url;
    return isStreamOriginPath(pathname) ? `${STREAM_ORIGIN}${url}` : url;
  }

  const origin = pageOrigin();
  if (!origin) {
    return url;
  }
  try {
    const parsed = new URL(url);
    if (parsed.origin !== origin || !isStreamOriginPath(parsed.pathname)) {
      return url;
    }
    return `${STREAM_ORIGIN}${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return url;
  }
};
