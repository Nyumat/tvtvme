import "server-only";
import { fetchEffect, runEffect, type EffectFetch } from "@/lib/effect";
import { readBoundedBody } from "@/lib/http/read-bounded-body";

import { fetchCurlResponse } from "./curl-response";

import type { Dispatcher } from "undici";
import {
  scrapeDirectDispatcher,
  scrapeProxyDispatcher,
  scrapeProxyUrl,
} from "./proxy";
import { scrapeUpstreamHeaders } from "./upstream-headers";
import {
  rotateScrapeVpnEgress,
  scrapeRateLimitRotateHostname,
} from "./vpn-rotate";
import {
  anyAbortSignal,
  isScrapeAborted,
  shouldRetryScrapeFetchAttempt,
  throwIfScrapeAborted,
} from "./abort";
import { getCachedRawFlagsSync } from "@/lib/flags/flipt-client";
import { scrapePreferProxyHostname as scrapeEmbedProxyHostname } from "./proxy-hosts";
import { isScrapeDirectOnlyShellHostname } from "./scrape-direct-only-hosts";
import { isMoviesapiStreamHostname } from "./providers/moviesapi-shared";

const FETCH_TIMEOUT_MS = 30_000;
const FETCH_RETRY_ATTEMPTS = 3;
const FETCH_RETRY_DELAY_MS = 750;
const CURL_FALLBACK_HOSTS =
  /(?:^kwik\.[a-z]+$|^cloudorchestranova\.com$|^stellarconductornexus\.com$|^vidsrc\.sh$|^data\.vidsrc(?:me\.ru|\.sh)$|(?:^|\.)(?:uwucdn\.top|owocdn\.top|opstream11\.com|opstream16\.com|goodstream\.cc|astroliteonline\.online|tripplestream\.online|glowhavenmedia\.cyou|1x2\.space|peregrinepalaver\.space|meadowlaneeducation\.cfd|tiktokcdn\.com|\.space|\.site|\.website)$)/i;

const VIDSRC_SCRAPE_HOST_PATTERN =
  /(?:^|\.)vsembed\.ru$|(?:^|\.)vidsrc-embed\.ru$|(?:^|\.)data\.vidsrcme\.ru$|^data\.vidsrc\.sh$|^vidsrc\.sh$|^stellarconductornexus\.com$|^cloudorchestranova\.com$|\.(?:space|site|website)$/i;

const BLOCKED_STATUSES = new Set([403, 429, 503]);

/** VidSrc embed, player, token, and CDN hosts (JWTs are bound to egress IP). */
export const isVidsrcScrapeHostname = (hostname: string): boolean =>
  VIDSRC_SCRAPE_HOST_PATTERN.test(hostname);

const isCineruvFamilyHostname = (hostname: string): boolean =>
  hostname === "cineruv.website" ||
  hostname === "www.cineruv.website" ||
  hostname === "api.cineruv.website" ||
  hostname === "movenerds.space" ||
  hostname === "www.movenerds.space" ||
  hostname === "api.movenerds.space";

export const scrapePreferProxyHostname = (hostname: string): boolean =>
  !isCineruvFamilyHostname(hostname) &&
  (hostname === "api.mkissa.net" ||
    hostname === "api.allanime.day" ||
    scrapeEmbedProxyHostname(hostname) ||
    (Boolean(scrapeProxyUrl()) && isVidsrcScrapeHostname(hostname)));

export const scrapeBypassesProxyHostname = (
  hostname: string,
  _url?: string,
): boolean => {
  // MoviesAPI Vidora CDNs should use gluetun when configured (not blanket workers.dev direct).
  if (isMoviesapiStreamHostname(hostname)) {
    return false;
  }

  // Cineruv / MovieNerds JSON and their HLS proxy live on *.website / *.space.
  // Those suffixes match the VidSrc proxy rule, but these hosts play from direct egress.
  if (isCineruvFamilyHostname(hostname)) {
    return true;
  }

  // Softsub CDN — must bypass before the VidSrc `*.space` host pattern.
  if (hostname === "sub.1x2.space") {
    return true;
  }

  // Anime CDN — must bypass before the VidSrc rotating `*.site` host pattern.
  if (/(?:^|\.)vivibebe\.site$/.test(hostname)) {
    return true;
  }

  // Megaplay mirror CDNs (kotocdn.site, nekostream, etc.) — segment fanout
  // must not share one gluetun IP via the VidSrc `*.site` proxy rule.
  if (
    /^megap\./i.test(hostname) ||
    hostname === "cdn.watching.onl" ||
    /^(?:kotocdn|nekostream|mikora|norami|akirax|shiora)\./i.test(hostname)
  ) {
    return true;
  }

  // Local dev has no VPN proxy — direct egress is fine. Prod must use gluetun so
  // JWT mint + playback share the same residential exit IP, not the VPS IP.
  if (isVidsrcScrapeHostname(hostname)) {
    return !scrapeProxyUrl();
  }

  return (
    isScrapeDirectOnlyShellHostname(hostname) ||
    hostname === "graphql.anilist.co" ||
    hostname === "www.wco.tv" ||
    hostname === "wcostream.com" ||
    hostname.endsWith(".wcostream.com") ||
    hostname === "cdn.animeonsen.xyz" ||
    hostname === "cdn.allanime.day" ||
    hostname === "mkissa.to" ||
    hostname === "vidnest.fun" ||
    hostname === "new.vidnest.fun" ||
    hostname === "promox.vidnest.fun" ||
    hostname === "api.kyren.moe" ||
    hostname === "kyren.moe" ||
    /(?:^|\.)(?:vivibebe\.site|megaplay\.buzz)$/.test(hostname) ||
    /mewstream/i.test(hostname) ||
    /^momo\./i.test(hostname) ||
    hostname === "momo.justanime.to" ||
    /\.workers\.dev$/i.test(hostname)
  );
};

type HostEgressPreference = "direct" | "proxy";

const HOST_EGRESS_TTL_MS = 5 * 60_000;
const MAX_HOST_EGRESS_ENTRIES = 128;
const hostEgressPreference = new Map<
  string,
  { preference: HostEgressPreference; expiresAt: number }
>();

const preferredEgressForHost = (
  hostname: string,
): HostEgressPreference | undefined => {
  const entry = hostEgressPreference.get(hostname);
  if (!entry) return;
  if (entry.expiresAt <= Date.now()) {
    hostEgressPreference.delete(hostname);
    return;
  }
  return entry.preference;
};

const rememberHostEgress = (
  hostname: string,
  preference: HostEgressPreference,
): void => {
  const now = Date.now();
  for (const [host, entry] of hostEgressPreference) {
    if (entry.expiresAt <= now) hostEgressPreference.delete(host);
  }
  hostEgressPreference.delete(hostname);
  while (hostEgressPreference.size >= MAX_HOST_EGRESS_ENTRIES) {
    const oldest = hostEgressPreference.keys().next().value;
    if (oldest === undefined) break;
    hostEgressPreference.delete(oldest);
  }
  hostEgressPreference.set(hostname, {
    preference,
    expiresAt: now + HOST_EGRESS_TTL_MS,
  });
};

export const resetScrapeHostEgressPreferences = (): void => {
  hostEgressPreference.clear();
};

export const scrapePreferDirectEgress = (): boolean => {
  const raw = getCachedRawFlagsSync();
  if (raw?.["global.scrape_proxy_required"]) {
    return false;
  }
  return process.env.SCRAPE_PREFER_DIRECT?.trim() !== "0";
};

type ScrapeFetchInit = RequestInit & {
  headers?: Record<string, string>;
  curlFallback?: boolean;
  timeoutMs?: number;
  /** Override default 3-attempt retry loop for hosts that hang on miss. */
  retryAttempts?: number;
  /** Skip preferDirect and send this request through SCRAPE_PROXY_URL. */
  forceProxy?: boolean;
};

const hostnameOf = (url: string): string => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};

/** Retry backoff must end when the caller aborts. Timeout stays on the attempt signal. */
const waitScrapeRetryDelay = (
  delayMs: number,
  signal?: AbortSignal | null,
): Promise<void> =>
  new Promise((resolve) => {
    if (delayMs <= 0 || signal?.aborted) {
      resolve();
      return;
    }

    let timer: ReturnType<typeof setTimeout>;
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });

const scrapeCurlFallback = async (
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
  proxyUrl?: string,
  method = "GET",
): Promise<Response | null> => {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  if (
    parsed.protocol !== "https:" ||
    !CURL_FALLBACK_HOSTS.test(parsed.hostname)
  ) {
    return null;
  }

  return fetchCurlResponse(url, headers, signal, proxyUrl, method);
};

export { DEFAULT_USER_AGENT, scrapeUpstreamHeaders } from "./upstream-headers";

export async function cancelResponseBody(response: Response): Promise<void> {
  if (response.bodyUsed) return;

  try {
    await response.body?.cancel();
  } catch {
    void 0;
  }
}

export async function scrapeFetch(
  url: string,
  init: ScrapeFetchInit = {},
): Promise<Response> {
  const { retryAttempts = FETCH_RETRY_ATTEMPTS, ...fetchInit } = init;
  let lastError: unknown;

  for (let attempt = 0; attempt < retryAttempts; attempt++) {
    throwIfScrapeAborted(fetchInit.signal);
    if (attempt > 0) {
      await waitScrapeRetryDelay(
        FETCH_RETRY_DELAY_MS * attempt,
        fetchInit.signal,
      );
      throwIfScrapeAborted(fetchInit.signal);
    }

    try {
      return await scrapeFetchOnce(url, fetchInit);
    } catch (error) {
      lastError = error;
      if (!shouldRetryScrapeFetchAttempt(fetchInit.signal)) {
        throw error instanceof Error
          ? error
          : new DOMException("Aborted", "AbortError");
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`scrapeFetch failed for ${hostnameOf(url) || "upstream"}`);
}

async function undiciRequest(
  url: string,
  requestInit: {
    method?: string;
    headers: Record<string, string>;
    body?: RequestInit["body"];
    signal: AbortSignal;
    redirect: RequestRedirect;
  },
  dispatcher: Dispatcher,
): Promise<Response> {
  const { fetch: undiciFetch } = await import("undici");
  return (await runEffect(
    fetchEffect({
      service: "scrape",
      input: url,
      fetchImpl: undiciFetch as unknown as EffectFetch,
      init: {
        method: requestInit.method ?? "GET",
        headers: requestInit.headers,
        body: requestInit.body,
        signal: requestInit.signal,
        redirect: requestInit.redirect,
        dispatcher,
      },
    }),
  )) as unknown as Response;
}

async function scrapeFetchOnce(
  url: string,
  init: ScrapeFetchInit = {},
): Promise<Response> {
  const {
    curlFallback = true,
    timeoutMs,
    forceProxy = false,
    ...fetchInit
  } = init;
  const timeoutSignal = AbortSignal.timeout(timeoutMs ?? FETCH_TIMEOUT_MS);
  const signal = fetchInit.signal
    ? anyAbortSignal(fetchInit.signal, timeoutSignal)
    : timeoutSignal;
  const referer = fetchInit.headers?.Referer;
  const upstreamHeaders = scrapeUpstreamHeaders(url, referer);

  const requestInit = {
    method: fetchInit.method ?? "GET",
    headers: {
      ...upstreamHeaders,
      ...fetchInit.headers,
    } as Record<string, string>,
    body: fetchInit.body,
    signal,
    redirect: (fetchInit.redirect ?? "follow") as RequestRedirect,
  };

  const hostname = hostnameOf(url);
  const proxyUrl = scrapeProxyUrl();
  const proxyDispatcher = proxyUrl ? scrapeProxyDispatcher() : undefined;
  const forceProxyEgress = forceProxy && Boolean(proxyDispatcher);
  const preferProxyOnly =
    forceProxyEgress ||
    (Boolean(hostname) &&
      Boolean(proxyUrl) &&
      Boolean(proxyDispatcher) &&
      scrapePreferProxyHostname(hostname));

  const preferDirect =
    !forceProxyEgress &&
    !preferProxyOnly &&
    Boolean(proxyUrl) &&
    Boolean(proxyDispatcher) &&
    scrapePreferDirectEgress() &&
    preferredEgressForHost(hostname) !== "proxy";

  const tryCurlFallback = async (
    egressProxyUrl: string | undefined,
    failed?: Response,
  ) => {
    // Combined `signal` also aborts on the 30s timeout. Only the caller stops the request.
    if (isScrapeAborted(fetchInit.signal)) {
      if (failed) await cancelResponseBody(failed);
      throwIfScrapeAborted(fetchInit.signal);
    }
    if (!curlFallback || isScrapeAborted(signal)) {
      return failed ?? null;
    }

    const fallback = await scrapeCurlFallback(
      url,
      requestInit.headers,
      signal,
      egressProxyUrl,
      requestInit.method,
    );
    if (!fallback) {
      return failed ?? null;
    }

    if (failed) {
      await cancelResponseBody(failed);
    }

    return fallback;
  };

  const attemptEgress = async (
    dispatcher: Dispatcher,
    egressProxyUrl: string | undefined,
    preference: HostEgressPreference,
  ): Promise<Response | "error"> => {
    try {
      const response = await undiciRequest(url, requestInit, dispatcher);

      if (BLOCKED_STATUSES.has(response.status)) {
        const fallback = await tryCurlFallback(egressProxyUrl, response);
        if (fallback && fallback !== response) {
          if (hostname && !scrapeBypassesProxyHostname(hostname, url)) {
            rememberHostEgress(hostname, preference);
          }
          return fallback;
        }
        return response;
      }

      if (hostname && !scrapeBypassesProxyHostname(hostname, url)) {
        rememberHostEgress(hostname, preference);
      }
      return response;
    } catch {
      if (isScrapeAborted(fetchInit.signal)) {
        throwIfScrapeAborted(fetchInit.signal);
      }
      if (isScrapeAborted(signal)) {
        return "error";
      }
      const fallback = await tryCurlFallback(egressProxyUrl);
      if (fallback) {
        if (hostname && !scrapeBypassesProxyHostname(hostname, url)) {
          rememberHostEgress(hostname, preference);
        }
        return fallback;
      }
      return "error";
    }
  };

  if (
    !forceProxyEgress &&
    hostname &&
    scrapeBypassesProxyHostname(hostname, url)
  ) {
    const directOnly = await attemptEgress(
      scrapeDirectDispatcher(),
      undefined,
      "direct",
    );
    if (directOnly !== "error") {
      return directOnly;
    }
    throwIfScrapeAborted(fetchInit.signal);
    throw new Error(`scrapeFetch failed for ${url}`);
  }

  if (preferDirect) {
    const directResult = await attemptEgress(
      scrapeDirectDispatcher(),
      undefined,
      "direct",
    );
    throwIfScrapeAborted(fetchInit.signal);
    if (
      directResult !== "error" &&
      !BLOCKED_STATUSES.has(directResult.status)
    ) {
      return directResult;
    }
    if (hostname && !scrapeBypassesProxyHostname(hostname, url)) {
      rememberHostEgress(hostname, "proxy");
    }
    if (directResult !== "error") {
      await cancelResponseBody(directResult);
    }
  }

  if (proxyDispatcher && proxyUrl) {
    throwIfScrapeAborted(fetchInit.signal);
    let proxyResult = await attemptEgress(proxyDispatcher, proxyUrl, "proxy");
    throwIfScrapeAborted(fetchInit.signal);

    if (
      proxyResult !== "error" &&
      proxyResult.status === 429 &&
      hostname &&
      scrapeRateLimitRotateHostname(hostname) &&
      (await rotateScrapeVpnEgress()).ok
    ) {
      await cancelResponseBody(proxyResult);
      throwIfScrapeAborted(fetchInit.signal);
      proxyResult = await attemptEgress(proxyDispatcher, proxyUrl, "proxy");
    }

    if (proxyResult !== "error") {
      return proxyResult;
    }
    throwIfScrapeAborted(fetchInit.signal);
    throw new Error(`scrapeFetch failed for ${url}`);
  }

  throwIfScrapeAborted(fetchInit.signal);
  const directOnly = await attemptEgress(
    scrapeDirectDispatcher(),
    undefined,
    "direct",
  );
  if (directOnly !== "error") {
    return directOnly;
  }

  throwIfScrapeAborted(fetchInit.signal);
  throw new Error(`scrapeFetch failed for ${url}`);
}

export async function scrapeFetchText(
  url: string,
  headers: Record<string, string> = {},
  options: {
    timeoutMs?: number;
    retryAttempts?: number;
    forceProxy?: boolean;
    signal?: AbortSignal;
    maxBytes?: number;
  } = {},
): Promise<{ status: number; text: string }> {
  const response = await scrapeFetch(url, {
    headers,
    timeoutMs: options.timeoutMs,
    retryAttempts: options.retryAttempts,
    forceProxy: options.forceProxy,
    signal: options.signal,
  });
  return {
    status: response.status,
    text:
      options.maxBytes === undefined
        ? await response.text()
        : new TextDecoder().decode(
            await readBoundedBody(response, options.maxBytes, true),
          ),
  };
}
