export const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/** Sent where a browser User-Agent is rejected. Stable on purpose. */
export const PRODUCT_USER_AGENT = "tvme";

export const userAgentForUpstreamUrl = (upstreamUrl: string): string => {
  try {
    const hostname = new URL(upstreamUrl).hostname;
    // WCO returns a false 404 for the usual browser UA, including media ranges.
    if (hostname === "wcostream.com" || hostname.endsWith(".wcostream.com")) {
      return PRODUCT_USER_AGENT;
    }
  } catch {
    // Invalid URLs retain the normal header; URL validation happens upstream.
  }
  return DEFAULT_USER_AGENT;
};

export const scrapeUpstreamHeaders = (
  upstreamUrl: string,
  referer: string | undefined,
  rangeHeader: string | null = null,
): Record<string, string> => {
  const headers: Record<string, string> = {
    Accept: "*/*",
    "Accept-Language": "en-US,en;q=0.9",
    "User-Agent": userAgentForUpstreamUrl(upstreamUrl),
  };

  const effectiveReferer =
    referer ??
    (() => {
      try {
        return new URL(upstreamUrl).origin;
      } catch {
        return undefined;
      }
    })();

  if (effectiveReferer) {
    headers.Referer = effectiveReferer;

    try {
      headers.Origin = new URL(effectiveReferer).origin;
    } catch {
      void 0;
    }
  }

  if (rangeHeader) {
    headers.Range = rangeHeader;
    // A gzip-capable request often makes the origin ignore Range and return
    // the whole file as 200. Seeking then has to read from byte 0.
    headers["Accept-Encoding"] = "identity";
  }

  return headers;
};
