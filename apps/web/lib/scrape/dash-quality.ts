import { MediaPlayer, type ErrorEvent, type MediaPlayerClass } from "dashjs";

import {
  bufferedAheadSeconds,
  isScrapeHlsMidstream,
  type BufferedMediaLike,
} from "@/lib/scrape/hls-quality";

const UNRECOVERABLE_DASH_HTTP_STATUS = new Set([403, 404, 410, 429, 451]);

const BENIGN_DASH_CONSOLE_PATTERNS = [
  /SourceBuffer has been removed from the parent media source/i,
  /getAllBufferRanges exception/i,
  /SourceBuffer append failed/i,
  /Failed to execute 'appendBuffer' on 'SourceBuffer'/i,
  /Failed to read the 'buffered' property from 'SourceBuffer'/i,
];

const DASH_APPEND_ERROR_CODE = 20;
const DASH_REMOVE_ERROR_CODE = 21;

export const isBenignScrapeDashConsoleMessage = (message: string): boolean =>
  BENIGN_DASH_CONSOLE_PATTERNS.some((pattern) => pattern.test(message));

const readErrorMessage = (reason: unknown): string => {
  if (reason instanceof Error) {
    return reason.message;
  }
  if (typeof reason === "string") {
    return reason;
  }
  return "";
};

const isMediaPlayerErrorEvent = (
  event: ErrorEvent,
): event is Extract<ErrorEvent, { error: { code: number } }> =>
  typeof event.error === "object" &&
  event.error !== null &&
  "code" in event.error &&
  typeof event.error.code === "number";

const isDownloadErrorEvent = (
  event: ErrorEvent,
): event is Extract<ErrorEvent, { error: "download" }> =>
  event.error === "download";

export const dashErrorHttpStatus = (event: ErrorEvent): number | undefined => {
  if (isDownloadErrorEvent(event)) {
    const status = event.event.request.status;
    return Number.isFinite(status) ? status : undefined;
  }

  if (!isMediaPlayerErrorEvent(event)) {
    return undefined;
  }

  const data = event.error.data;
  if (!data || typeof data !== "object") {
    return undefined;
  }

  const request = (data as { request?: XMLHttpRequest }).request;
  if (request && Number.isFinite(request.status)) {
    return request.status;
  }

  const httpRequest = (data as { httpRequest?: { status?: number } })
    .httpRequest;
  if (httpRequest && Number.isFinite(httpRequest.status)) {
    return httpRequest.status;
  }

  return undefined;
};

export const isBenignScrapeDashError = (event: ErrorEvent): boolean => {
  if (!isMediaPlayerErrorEvent(event)) {
    return false;
  }

  const { code, message } = event.error;
  if (code !== DASH_APPEND_ERROR_CODE && code !== DASH_REMOVE_ERROR_CODE) {
    return false;
  }

  return /removed from the parent media source/i.test(message ?? "");
};

export const isUnrecoverableScrapeDashError = (event: ErrorEvent): boolean => {
  const status = dashErrorHttpStatus(event);
  if (status !== undefined && UNRECOVERABLE_DASH_HTTP_STATUS.has(status)) {
    return true;
  }

  if (!isMediaPlayerErrorEvent(event)) {
    return false;
  }

  const { code } = event.error;
  return code === 23 || code === 24;
};

export const shouldFailoverScrapeDashError = (
  event: ErrorEvent,
  midstream: boolean,
): boolean => {
  if (isBenignScrapeDashError(event)) {
    return false;
  }

  if (!midstream) {
    return true;
  }

  return isUnrecoverableScrapeDashError(event);
};

export type ScrapeDashInstanceOptions = {
  getVideo?: () => BufferedMediaLike | null;
  onRecoveryExhausted?: (event: ErrorEvent) => void;
};

export const configureScrapeDashInstance = (
  dash: MediaPlayerClass,
  options?: ScrapeDashInstanceOptions,
): (() => void) => {
  dash.updateSettings({
    debug: {
      logLevel: 0,
    },
  });

  let fragmentRetries = 0;

  const onError = (event: ErrorEvent) => {
    if (isBenignScrapeDashError(event)) {
      return;
    }

    const video = options?.getVideo?.() ?? null;
    const midstream = isScrapeHlsMidstream(video);
    const bufferedAhead = bufferedAheadSeconds(video);
    const fragmentFailure =
      isMediaPlayerErrorEvent(event) &&
      event.error.code ===
        MediaPlayer.errors.FRAGMENT_LOADER_LOADING_FAILURE_ERROR_CODE;

    if (
      fragmentFailure &&
      midstream &&
      !isUnrecoverableScrapeDashError(event) &&
      fragmentRetries < (bufferedAhead >= 3 ? 2 : 1)
    ) {
      fragmentRetries += 1;
      return;
    }

    if (!shouldFailoverScrapeDashError(event, midstream)) {
      return;
    }

    options?.onRecoveryExhausted?.(event);
  };

  dash.on(MediaPlayer.events.ERROR, onError);

  return () => {
    dash.off(MediaPlayer.events.ERROR, onError);
  };
};

export const installScrapeDashRuntimeGuards = (): (() => void) => {
  const onUnhandledRejection = (event: PromiseRejectionEvent) => {
    if (!isBenignScrapeDashConsoleMessage(readErrorMessage(event.reason))) {
      return;
    }
    event.preventDefault();
  };

  const originalConsoleError = console.error;
  const filteredConsoleError: typeof console.error = (...args) => {
    const message = args
      .map((arg) => {
        if (typeof arg === "string") {
          return arg;
        }
        if (arg instanceof Error) {
          return arg.message;
        }
        return "";
      })
      .join(" ");

    if (isBenignScrapeDashConsoleMessage(message)) {
      return;
    }

    originalConsoleError(...args);
  };

  console.error = filteredConsoleError;
  window.addEventListener("unhandledrejection", onUnhandledRejection);

  return () => {
    console.error = originalConsoleError;
    window.removeEventListener("unhandledrejection", onUnhandledRejection);
  };
};
