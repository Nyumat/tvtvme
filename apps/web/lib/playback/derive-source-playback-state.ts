import type { DirectPlaybackStatus } from "@tvtvme/playback";
import { match } from "ts-pattern";

import {
  errorRecoveryActions,
  playbackFailureFromMessage,
  type PlaybackFailure,
  type PlaybackStatusAction,
} from "@/lib/playback/playback-failure";
import {
  checkedSourceCount,
  scrapeSources,
} from "@/lib/playback/source-discovery-progress";
import type { SourceOverlayItem } from "@/lib/scrape/source-overlay";

export type SourceView = SourceOverlayItem;

export type SourcePlaybackState =
  | {
      phase: "discovering";
      sources: SourceView[];
      checked: number;
      total: number;
      message: string;
      iframeEscape: SourceView | null;
    }
  | {
      phase: "starting";
      source: SourceView | null;
      message: string;
    }
  | {
      phase: "still-there";
      source: SourceView | null;
      message: string;
      elapsedMs: number;
    }
  | {
      phase: "error";
      failure: PlaybackFailure;
      sources: SourceView[];
      fallback: SourceView | null;
    }
  | {
      phase: "success";
      source: SourceView | null;
    };

type HeroScrapeStatus = "idle" | "scraping" | "playing" | "error";

export type DeriveSourcePlaybackInput = {
  isDirectMode: boolean;
  scrapeStatus: HeroScrapeStatus;
  directStatus?: DirectPlaybackStatus;
  hasManifest: boolean;
  mediaReady: boolean;
  isResolvingEpisode?: boolean;
  stillWaiting: boolean;
  elapsedMs: number;
  sources: SourceView[];
  error: string | null;
  boundSource?: SourceView | null;
};

const settledFailure = (status: SourceView["status"]): boolean =>
  status === "failure" || status === "unavailable" || status === "skipped";

export function formatElapsed(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes <= 0) {
    return `${seconds}s`;
  }
  return `${minutes}m ${seconds.toString().padStart(2, "0")}s`;
}

export function availableEmbed(
  sources: readonly SourceView[],
): SourceView | null {
  return (
    sources.find(
      (source) => source.kind === "embed" && source.status !== "unavailable",
    ) ?? null
  );
}

export function iframeEscapeSource(
  sources: readonly SourceView[],
): SourceView | null {
  const embed = availableEmbed(sources);
  if (!embed) {
    return null;
  }

  const scrapeSources = sources.filter((source) => source.kind === "scrape");
  const stillLooking = scrapeSources.some(
    (source) => source.status === "waiting" || source.status === "pending",
  );
  if (stillLooking) {
    return null;
  }

  const hasSuccess = scrapeSources.some(
    (source) => source.status === "success",
  );
  const allFailed =
    scrapeSources.length > 0 &&
    scrapeSources.every((source) => settledFailure(source.status));

  if (hasSuccess || !allFailed) {
    return null;
  }
  return embed;
}

function boundOrNamed(
  boundSource: SourceView | null | undefined,
  sources: readonly SourceView[],
): SourceView | null {
  if (boundSource) {
    return boundSource;
  }
  return (
    sources.find(
      (source) => source.kind === "scrape" && source.status === "success",
    ) ?? null
  );
}

function stillThereMessage(elapsedMs: number): string {
  return `Still waiting · ${formatElapsed(elapsedMs)}`;
}

export function deriveSourcePlaybackState(
  input: DeriveSourcePlaybackInput,
): SourcePlaybackState | null {
  const resolving = input.isResolvingEpisode === true;
  const sources = input.sources;
  const bound = boundOrNamed(input.boundSource, sources);

  if (input.isDirectMode) {
    const directStatus = input.directStatus ?? "idle";
    if (directStatus === "error") {
      return {
        phase: "error",
        failure: playbackFailureFromMessage(input.error, {
          sourceName: bound?.name,
        }),
        sources,
        fallback: availableEmbed(sources),
      };
    }

    const keepPlayer =
      input.hasManifest &&
      (directStatus === "playing" || directStatus === "loading");
    const discovering =
      (directStatus === "loading" || directStatus === "idle") && !keepPlayer;
    const starting = keepPlayer && !input.mediaReady;

    if (input.stillWaiting && !input.mediaReady && starting) {
      return {
        phase: "still-there",
        source: bound,
        message: stillThereMessage(input.elapsedMs),
        elapsedMs: input.elapsedMs,
      };
    }

    if (starting) {
      return {
        phase: "starting",
        source: bound,
        message: "",
      };
    }

    if (discovering) {
      return {
        phase: "discovering",
        sources,
        checked: checkedSourceCount(sources),
        total: scrapeSources(sources).length,
        message: "",
        iframeEscape: iframeEscapeSource(sources),
      };
    }

    if (input.mediaReady && directStatus === "playing") {
      return { phase: "success", source: bound };
    }

    return null;
  }

  if (input.scrapeStatus === "error") {
    return {
      phase: "error",
      failure: playbackFailureFromMessage(input.error, {
        sourceName: bound?.name,
      }),
      sources,
      fallback: availableEmbed(sources),
    };
  }

  if (resolving && input.scrapeStatus === "idle") {
    return {
      phase: "discovering",
      sources,
      checked: checkedSourceCount(sources),
      total: scrapeSources(sources).length,
      message: "",
      iframeEscape: null,
    };
  }

  const keepPlayer =
    input.hasManifest &&
    (input.scrapeStatus === "playing" || input.scrapeStatus === "scraping");
  const discovering = input.scrapeStatus === "scraping" && !keepPlayer;
  const starting = keepPlayer && !input.mediaReady;

  if (input.stillWaiting && !input.mediaReady && starting) {
    return {
      phase: "still-there",
      source: bound,
      message: stillThereMessage(input.elapsedMs),
      elapsedMs: input.elapsedMs,
    };
  }

  if (starting) {
    return {
      phase: "starting",
      source: bound,
      message: "",
    };
  }

  if (discovering) {
    return {
      phase: "discovering",
      sources,
      checked: checkedSourceCount(sources),
      total: scrapeSources(sources).length,
      message: "",
      iframeEscape: iframeEscapeSource(sources),
    };
  }

  if (input.mediaReady && input.scrapeStatus === "playing") {
    return { phase: "success", source: bound };
  }

  return null;
}

export function statusPanelActions(
  state: SourcePlaybackState,
  options: { canNextSource: boolean; canClose: boolean },
): PlaybackStatusAction[] {
  return match(state)
    .with(
      { phase: "discovering" },
      { phase: "starting" },
      { phase: "success" },
      () => [],
    )
    .with({ phase: "still-there" }, () => [
      {
        id: "resume-scraping" as const,
        label: "Resume",
        emphasis: "primary" as const,
      },
    ])
    .with({ phase: "error" }, (failed) =>
      errorRecoveryActions({
        failure: failed.failure,
        fallbackId: failed.fallback?.id,
        canNextSource: options.canNextSource,
        canClose: options.canClose,
      }),
    )
    .exhaustive();
}
