import { match } from "ts-pattern";

import type { PlaybackFailureReason } from "@/lib/direct/playbackFailure";

export type PlaybackFailureCategory =
  | "network"
  | "upstream-unavailable"
  | "decode"
  | "transcode"
  | "timeout"
  | "adblock"
  | "all-sources-exhausted"
  | "maintenance"
  | "unknown";

export type PlaybackFailure = {
  category: PlaybackFailureCategory;
  message: string;
  sourceName?: string;
  httpStatus?: number;
  recoverable?: boolean;
};

export type PlaybackFailureActionId =
  | "retry"
  | "next-source"
  | "iframe"
  | "change-source"
  | "resume-scraping"
  | "close";

export type PlaybackStatusAction = {
  id: PlaybackFailureActionId;
  label: string;
  emphasis: "primary" | "secondary" | "link";
  serverId?: string;
};

export const ALL_SOURCES_EXHAUSTED_MESSAGE = "No playable source found.";

const FALLBACK_MESSAGE = "Playback failed for this stream.";

export function playbackFailureTitle(failure: PlaybackFailure): string {
  return match(failure.category)
    .with("network", () => "Connection problem")
    .with("upstream-unavailable", () => "Source unavailable")
    .with("decode", () => "Couldn't play this stream")
    .with("transcode", () => "Transcode failed")
    .with("timeout", () => "This stream didn't start")
    .with("adblock", () => "A blocker may be stopping playback")
    .with("all-sources-exhausted", () => "Couldn't start playback")
    .with("maintenance", () => "Playback is paused")
    .with("unknown", () => "Couldn't start playback")
    .exhaustive();
}

export function playbackFailureFromReason(
  reason: PlaybackFailureReason,
  sourceName?: string,
): PlaybackFailure {
  return match(reason)
    .with("source_forbidden", () => ({
      category: "upstream-unavailable" as const,
      message: "The source refused the request.",
      sourceName,
      httpStatus: 403,
      recoverable: true,
    }))
    .with("source_not_found", () => ({
      category: "upstream-unavailable" as const,
      message: "The source file is missing.",
      sourceName,
      httpStatus: 404,
      recoverable: true,
    }))
    .with("source_unavailable", () => ({
      category: "upstream-unavailable" as const,
      message: "The source is unreachable.",
      sourceName,
      recoverable: true,
    }))
    .with("transcode_failed", () => ({
      category: "transcode" as const,
      message: "Transcode failed for this stream.",
      sourceName,
      recoverable: true,
    }))
    .with("decode_failed", () => ({
      category: "decode" as const,
      message: "This stream couldn't be decoded.",
      sourceName,
      recoverable: true,
    }))
    .with("start_timeout", () => ({
      category: "timeout" as const,
      message: "This stream didn't start.",
      sourceName,
      recoverable: true,
    }))
    .with("no_engine", () => ({
      category: "unknown" as const,
      message: "No player can open this stream.",
      sourceName,
      recoverable: false,
    }))
    .with("all_exhausted", () => ({
      category: "all-sources-exhausted" as const,
      message: ALL_SOURCES_EXHAUSTED_MESSAGE,
      sourceName,
      recoverable: true,
    }))
    .with("unknown", () => ({
      category: "unknown" as const,
      message: FALLBACK_MESSAGE,
      sourceName,
      recoverable: true,
    }))
    .exhaustive();
}

export function playbackFailureFromMessage(
  message: string | null | undefined,
  options?: { sourceName?: string; httpStatus?: number },
): PlaybackFailure {
  const text = message?.trim() || FALLBACK_MESSAGE;
  const lower = text.toLowerCase();
  const sourceName = options?.sourceName;
  const httpStatus = options?.httpStatus;

  if (
    lower.includes("no playable source") ||
    lower.includes("all sources") ||
    lower.includes("all direct streams")
  ) {
    return {
      category: "all-sources-exhausted",
      message: text,
      sourceName,
      recoverable: true,
    };
  }

  if (httpStatus === 403 || lower.includes("forbidden")) {
    return {
      category: "upstream-unavailable",
      message: text,
      sourceName,
      httpStatus: httpStatus ?? 403,
      recoverable: true,
    };
  }

  if (
    httpStatus === 404 ||
    lower.includes("not found") ||
    lower.includes("missing")
  ) {
    return {
      category: "upstream-unavailable",
      message: text,
      sourceName,
      httpStatus: httpStatus ?? (lower.includes("not found") ? 404 : undefined),
      recoverable: true,
    };
  }

  if (lower.includes("maintenance")) {
    return {
      category: "maintenance",
      message: text,
      sourceName,
      recoverable: false,
    };
  }

  if (lower.includes("adblock") || lower.includes("ad blocker")) {
    return {
      category: "adblock",
      message: text,
      sourceName,
      recoverable: true,
    };
  }

  if (lower.includes("transcode")) {
    return {
      category: "transcode",
      message: text,
      sourceName,
      recoverable: true,
    };
  }

  if (lower.includes("decode")) {
    return {
      category: "decode",
      message: text,
      sourceName,
      recoverable: true,
    };
  }

  if (
    lower.includes("didn't start") ||
    lower.includes("timed out") ||
    lower.includes("timeout")
  ) {
    return {
      category: "timeout",
      message: text,
      sourceName,
      recoverable: true,
    };
  }

  if (
    lower.includes("network") ||
    lower.includes("offline") ||
    lower.includes("failed to fetch")
  ) {
    return {
      category: "network",
      message: text,
      sourceName,
      httpStatus,
      recoverable: true,
    };
  }

  if (httpStatus != null && httpStatus >= 400) {
    return {
      category: "upstream-unavailable",
      message: text,
      sourceName,
      httpStatus,
      recoverable: true,
    };
  }

  return {
    category: "unknown",
    message: text,
    sourceName,
    httpStatus,
    recoverable: true,
  };
}

function withEmphasis(
  actions: Array<Omit<PlaybackStatusAction, "emphasis">>,
): PlaybackStatusAction[] {
  return actions.slice(0, 3).map((action, index) => ({
    ...action,
    emphasis: index === 0 ? "primary" : index === 1 ? "secondary" : "link",
  }));
}

export function errorRecoveryActions(input: {
  failure: PlaybackFailure;
  fallbackId?: string;
  canNextSource: boolean;
  canClose: boolean;
}): PlaybackStatusAction[] {
  const ordered: Array<Omit<PlaybackStatusAction, "emphasis">> = [];

  if (input.failure.recoverable !== false) {
    ordered.push({ id: "retry", label: "Try again" });
  }

  if (input.canNextSource) {
    ordered.push({ id: "next-source", label: "Try next source" });
  }

  if (input.fallbackId) {
    ordered.push({
      id: "iframe",
      label: "Try alternate player (may show ads)",
      serverId: input.fallbackId,
    });
  }

  if (input.canClose) {
    ordered.push({ id: "close", label: "Close" });
  }

  return withEmphasis(ordered);
}

export function engineRecoveryActions(input: {
  canRetry: boolean;
  canNextSource: boolean;
  canChangeSource: boolean;
}): PlaybackStatusAction[] {
  const ordered: Array<Omit<PlaybackStatusAction, "emphasis">> = [];

  if (input.canRetry) {
    ordered.push({ id: "retry", label: "Try again" });
  }
  if (input.canNextSource) {
    ordered.push({ id: "next-source", label: "Try next source" });
  }
  if (input.canChangeSource) {
    ordered.push({ id: "change-source", label: "Change source" });
  }

  return withEmphasis(ordered);
}
