"use client";

import { ensureCapSession } from "@/lib/cap/client";
import {
  NYUMAT_CLIENT_HEADER,
  NYUMAT_CLIENT_VALUE,
} from "@/lib/api/request-guard";
import { isStreamOriginUrl, toStreamOriginUrl } from "@/lib/stream-origin";

let installed = false;

const resolveRequestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === "string") {
    return input;
  }
  if (input instanceof URL) {
    return input.href;
  }
  return input.url;
};

export const isInternalApiRequest = (url: string): boolean => {
  if (url.startsWith("/api/")) {
    return true;
  }

  try {
    const parsed = new URL(url, window.location.origin);
    return (
      (parsed.origin === window.location.origin || isStreamOriginUrl(url)) &&
      parsed.pathname.startsWith("/api/")
    );
  } catch {
    return false;
  }
};

export const withNyumatClientHeaders = (
  init?: RequestInit,
): RequestInit | undefined => {
  const headers = new Headers(init?.headers);
  if (!headers.has(NYUMAT_CLIENT_HEADER)) {
    headers.set(NYUMAT_CLIENT_HEADER, NYUMAT_CLIENT_VALUE);
  }
  return { ...init, headers };
};

const shouldRetryCap = (response: Response, url: string): boolean =>
  isInternalApiRequest(url) &&
  response.status === 403 &&
  response.headers.get("x-cap-required") === "1";

export const installBrowserApiFetch = (): void => {
  if (installed || typeof window === "undefined") {
    return;
  }

  installed = true;
  const nativeFetch = window.fetch.bind(window);

  window.fetch = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    // Stream split: playback/SSE paths go to NEXT_PUBLIC_STREAM_ORIGIN (no-op when unset).
    // Request objects are passed through untouched.
    const requestInput =
      typeof input === "string" || input instanceof URL
        ? toStreamOriginUrl(resolveRequestUrl(input))
        : input;
    const url = resolveRequestUrl(requestInput);
    const nextInit = isInternalApiRequest(url)
      ? withNyumatClientHeaders(init)
      : init;

    const response = await nativeFetch(requestInput, nextInit);
    if (!shouldRetryCap(response, url)) {
      return response;
    }

    await ensureCapSession();
    return nativeFetch(requestInput, nextInit);
  };
};
