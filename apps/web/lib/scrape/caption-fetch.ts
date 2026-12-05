import "server-only";

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { Agent } from "undici";
import { fetchEffect, HttpFailure, runEffect } from "@/lib/effect";
import { scrapeUpstreamHeaders } from "./upstream-headers";

export class CaptionFetchError extends Error {
  constructor(
    public readonly code:
      | "unsafe-target"
      | "network"
      | "http-transient"
      | "http-permanent",
    public readonly status?: number,
  ) {
    super(code);
    this.name = "CaptionFetchError";
  }
}

/** Only globally routable addresses. This also runs in the connection's DNS lookup. */
export const isPublicCaptionAddress = (address: string): boolean => {
  const normalized = address.toLowerCase().replace(/^\[|\]$/g, "");
  if (isIP(normalized) === 4) {
    const [a = 0, b = 0] = normalized.split(".").map(Number);
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && [0, 168].includes(b)) ||
      (a === 198 && [18, 19, 51].includes(b)) ||
      (a === 203 && b === 0)
    );
  }
  // Restrict IPv6 to global unicast. Reject mapped IPv4, local/special and documentation space.
  return (
    isIP(normalized) === 6 &&
    /^[23][0-9a-f]{3}:/.test(normalized) &&
    !normalized.startsWith("2001:db8:") &&
    !normalized.startsWith("2001:0:") &&
    !normalized.startsWith("2002:")
  );
};

export const validateCaptionTarget = (value: string): URL => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new CaptionFetchError("unsafe-target");
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "metadata" ||
    host.endsWith(".internal") ||
    (isIP(host) !== 0 && !isPublicCaptionAddress(host))
  ) {
    throw new CaptionFetchError("unsafe-target");
  }
  return url;
};

/** Redirects are manual; credentials do not follow unrelated origins. No proxy can re-resolve a vetted name. */
export async function fetchCaptionResponse(
  value: string,
  options: { referer?: string; cookies?: string; signal: AbortSignal },
): Promise<{ response: Response; url: string; dispose: () => Promise<void> }> {
  let current = validateCaptionTarget(value);
  const originalOrigin = current.origin;
  const agent = new Agent({
    connect: {
      lookup(hostname, settings, callback) {
        void lookup(hostname, { all: true, verbatim: true }).then(
          (addresses) => {
            if (
              !addresses.length ||
              addresses.some(({ address }) => !isPublicCaptionAddress(address))
            ) {
              callback(new CaptionFetchError("unsafe-target"), "", 4);
              return;
            }
            // The validated addresses are the exact addresses supplied to the socket.
            if (typeof settings === "object" && settings.all) {
              callback(null, addresses);
            } else {
              const first = addresses[0];
              if (!first) {
                callback(new CaptionFetchError("unsafe-target"), "", 4);
                return;
              }
              callback(null, first.address, first.family);
            }
          },
          () => callback(new CaptionFetchError("network"), "", 4),
        );
      },
    },
  });
  const dispose = async () => {
    await agent.destroy();
  };
  try {
    for (let hop = 0; hop <= 3; hop += 1) {
      options.signal.throwIfAborted();
      const headers = scrapeUpstreamHeaders(current.href, options.referer);
      if (options.cookies && current.origin === originalOrigin)
        headers.Cookie = options.cookies;
      let response: Response;
      try {
        response = await runEffect(
          fetchEffect({
            service: "caption",
            input: current.href,
            init: {
              headers,
              signal: options.signal,
              redirect: "manual",
              cache: "no-store",
              dispatcher: agent,
            },
          }),
        );
      } catch (error) {
        // HttpFailure sits above the lookup error. Rethrow that cause so the
        // walk below still finds CaptionFetchError within its depth limit.
        if (error instanceof HttpFailure && error.cause !== undefined) {
          throw error.cause;
        }
        throw error;
      }
      if (![301, 302, 303, 307, 308].includes(response.status)) {
        return { response, url: current.href, dispose };
      }
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location || hop === 3)
        throw new CaptionFetchError("http-permanent", response.status);
      const next = validateCaptionTarget(new URL(location, current).href);
      if (current.protocol === "https:" && next.protocol !== "https:")
        throw new CaptionFetchError("unsafe-target");
      current = next;
    }
    throw new CaptionFetchError("network");
  } catch (error) {
    await dispose();
    if (options.signal.aborted) throw options.signal.reason;
    let cause: unknown = error;
    for (let depth = 0; depth < 5 && cause instanceof Error; depth += 1) {
      if (cause instanceof CaptionFetchError) throw cause;
      cause = cause.cause;
    }
    throw new CaptionFetchError("network");
  }
}
