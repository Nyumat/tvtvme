"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  toPlayableManifestFromScrape,
  type ScrapePlaybackPayload,
} from "@/lib/playback/to-playable-manifest";
import { snapshotLivePlayback } from "@/lib/playback/retain-live-playback";
import {
  createProviderLookupRunner,
  requestDeferredSubtitlesViaApi,
  requestedTmdbAudioLanguage,
  scrapeAudioMatch,
  type DeferredSubtitleRequester,
  type ScrapeRequester,
} from "@/lib/playback/provider-lookup";
import {
  buildSourceLookupKey,
  sourceLookupCache,
  SOURCE_LOOKUP_CACHE_TTL_MS,
  type SourceLookupCache,
  type SourceLookupItemPatch,
  type SourceLookupRunner,
  type SourceLookupWinner,
} from "@/lib/playback/source-lookup-cache";
import { logSourceResolveTelemetry } from "@/lib/playback/source-resolve-telemetry";
import type { PlayableManifest } from "@tvtvme/playback";
import {
  pinLastSuccessfulProvider,
  readLastSuccessfulProvider,
  rememberLastSuccessfulProvider,
} from "@/lib/playback/last-successful-source";
import { buildPinnedProviderResolveOrder } from "@/lib/scrape/next-provider";
import { mergePayloadSubtitles } from "@/lib/scrape/subtitle-harvest";
import type { ScrapeItem, ScrapeItemStatus } from "@/lib/scrape/types";

export type PlaybackResolveStatus = "idle" | "scraping" | "playing" | "error";

export const shouldLoadCatalogSubtitles = (
  winner: Pick<SourceLookupWinner, "providerId" | "subtitlesDeferred"> & {
    payload?: Pick<ScrapePlaybackPayload, "nativeSubtitleTrackCount">;
  },
): boolean =>
  winner.subtitlesDeferred === true &&
  !(
    winner.providerId === "direct" &&
    (winner.payload?.nativeSubtitleTrackCount ?? 0) > 0
  );

export type PlaybackResolveConfig<
  TInput,
  TResult extends ScrapePlaybackPayload,
> = {
  mediaKeyFor: (input: TInput) => string;
  /** playback is only retained across lookups that share this key. */
  episodeKeyFor?: (input: TInput) => string;
  providerOrderFor: (input: TInput) => readonly string[];
  providerLabels: Record<string, string>;
  buildScrapeBody: (
    input: TInput,
    providerId: string,
  ) => Record<string, unknown>;
  allFailedError?: string;
  onAllProvidersFailed?: () => void;
  mapResult?: (payload: ScrapePlaybackPayload) => TResult;
  /** identifies a lookup: episode plus any audio preferences sent upstream. */
  lookupKeyFor?: (input: TInput) => string;
  subtitleRequestFor?: (input: TInput) => Record<string, unknown> | null;
  lookupCache?: SourceLookupCache;
  requestScrape?: ScrapeRequester;
  requestSubtitles?: DeferredSubtitleRequester;
  /**
   * Alternate input retried once when the primary lookup finds no playable
   * source — e.g. falling back from a dub the title never received to its sub.
   */
  lookupFallbackFor?: (input: TInput) => TInput | null;
  onProviderNotice?: (message: string) => void;
};

export type PlaybackResolveOptions = {
  pinnedProviderId?: string;
  fresh?: boolean;
  retain?: boolean;
  /** Internal continuation: preserve the bounded playback recovery budget. */
  recoveringPlayback?: boolean;
  /** Only use the failed provider again if every alternative misses. */
  refreshProviderId?: string;
  manual?: boolean;
};

export type PlaybackPrefetchHandle = {
  done: Promise<ScrapePlaybackPayload | null>;
  cancel: () => void;
};

type ResultSource<TInput> = {
  runId: number;
  input: TInput;
  providerId: string;
  lookupKey: string;
  cached: boolean;
  resolvedAt: number;
  pinnedProviderId?: string;
};

const initialOverlayItems = (
  providerOrder: readonly string[],
  providerLabels: Record<string, string>,
): ScrapeItem[] =>
  providerOrder.map((providerId) => ({
    providerId,
    name: providerLabels[providerId] ?? providerId,
    status: "waiting" as ScrapeItemStatus,
  }));

export function usePlaybackResolve<
  TInput,
  TResult extends ScrapePlaybackPayload = ScrapePlaybackPayload,
>(config: PlaybackResolveConfig<TInput, TResult>) {
  const {
    mediaKeyFor,
    providerOrderFor,
    providerLabels,
    buildScrapeBody,
    allFailedError = "No playable source found.",
    onAllProvidersFailed,
    mapResult = (payload) => payload as TResult,
    episodeKeyFor = mediaKeyFor,
    lookupKeyFor = mediaKeyFor,
    subtitleRequestFor,
    lookupCache = sourceLookupCache,
    requestScrape,
    requestSubtitles = requestDeferredSubtitlesViaApi,
    lookupFallbackFor,
    onProviderNotice,
  } = config;

  const [items, setItems] = useState<ScrapeItem[]>([]);
  const [status, setStatus] = useState<PlaybackResolveStatus>("idle");
  const [activeProviderId, setActiveProviderId] = useState<string | null>(null);
  const [result, setResult] = useState<TResult | null>(null);
  const [manifest, setManifest] = useState<PlayableManifest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [playbackRevision, setPlaybackRevision] = useState(0);
  const [episodeKey, setEpisodeKey] = useState<string | null>(null);

  const runIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const statusRef = useRef(status);
  const resultRef = useRef(result);
  const manifestRef = useRef(manifest);
  const episodeKeyRef = useRef<string | null>(null);
  const resultSourceRef = useRef<ResultSource<TInput> | null>(null);
  const discoveryHeldRef = useRef(false);
  const heldLookupRef = useRef<{
    key: string;
    release: () => void;
  } | null>(null);
  const playbackRecoveryRef = useRef({
    failed: new Set<string>(),
    refreshed: new Set<string>(),
  });
  const retainedPlaybackRef = useRef<ReturnType<
    typeof snapshotLivePlayback<TResult>
  > | null>(null);
  statusRef.current = status;
  resultRef.current = result;
  manifestRef.current = manifest;

  const stopRace = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const restoreRetainedPlayback = useCallback(() => {
    const retained = retainedPlaybackRef.current;
    if (!retained) {
      return false;
    }
    setResult(retained.result);
    setManifest(retained.manifest);
    setStatus("playing");
    setActiveProviderId(retained.result.providerId);
    setError(null);
    if (resultSourceRef.current) {
      resultSourceRef.current.runId = runIdRef.current;
    }
    retainedPlaybackRef.current = null;
    return true;
  }, []);

  const patchItem = useCallback(
    (
      providerId: string,
      patch: Partial<Pick<ScrapeItem, "status" | "error">>,
    ) => {
      setItems((current) =>
        current.map((item) =>
          item.providerId === providerId ? { ...item, ...patch } : item,
        ),
      );
    },
    [],
  );

  const holdLookup = useCallback(
    (key: string) => {
      if (!discoveryHeldRef.current) return;
      if (heldLookupRef.current?.key === key) return;
      heldLookupRef.current?.release();
      heldLookupRef.current = { key, release: lookupCache.retain(key) };
    },
    [lookupCache],
  );

  const createRunner = useCallback(
    (
      input: TInput,
      providerOrder: readonly string[],
      pinnedProviderId?: string,
    ) =>
      createProviderLookupRunner({
        providerOrder,
        pinnedProviderId,
        buildBody: (providerId) => buildScrapeBody(input, providerId),
        requestScrape,
      }),
    [buildScrapeBody, requestScrape],
  );

  const loadDeferredSubtitles = useCallback(
    async (
      runId: number,
      input: TInput,
      lookupKey: string | null,
      winner: SourceLookupWinner,
      signal: AbortSignal,
    ) => {
      if (!shouldLoadCatalogSubtitles(winner)) {
        return;
      }

      const body = subtitleRequestFor?.(input);
      if (!body) {
        return;
      }

      const subtitles = await requestSubtitles(body, signal).catch(() => []);
      if (
        runId !== runIdRef.current ||
        signal.aborted ||
        subtitles.length === 0
      ) {
        return;
      }

      const payload = mergePayloadSubtitles(winner.payload, subtitles);
      if (lookupKey) {
        lookupCache.replace(lookupKey, {
          ...winner,
          payload,
          subtitlesDeferred: false,
        });
      }
      const mapped = mapResult(payload);
      setResult(mapped);
      setManifest(toPlayableManifestFromScrape(mapped));
    },
    [lookupCache, mapResult, requestSubtitles, subtitleRequestFor],
  );

  const startResolve = useCallback(
    async (input: TInput, options?: PlaybackResolveOptions) => {
      stopRace();
      runIdRef.current += 1;
      const runId = runIdRef.current;
      const controller = new AbortController();
      abortRef.current = controller;

      const nextEpisodeKey = episodeKeyFor(input);
      const sameEpisode = episodeKeyRef.current === nextEpisodeKey;
      retainedPlaybackRef.current =
        sameEpisode && options?.retain !== false
          ? snapshotLivePlayback({
              status: statusRef.current,
              result: resultRef.current,
              manifest: manifestRef.current,
            })
          : null;
      episodeKeyRef.current = nextEpisodeKey;
      setEpisodeKey(nextEpisodeKey);

      if (!options?.recoveringPlayback) {
        playbackRecoveryRef.current = {
          failed: new Set<string>(),
          refreshed: new Set<string>(),
        };
      }
      const failedProviders = playbackRecoveryRef.current.failed;
      const availableProviders = providerOrderFor(input).filter(
        (providerId) =>
          !failedProviders.has(providerId) ||
          providerId === options?.pinnedProviderId,
      );
      const pinnedProviderId =
        options?.pinnedProviderId &&
        availableProviders.includes(options.pinnedProviderId)
          ? options.pinnedProviderId
          : undefined;
      const stableOrder = options?.manual
        ? pinnedProviderId
          ? [pinnedProviderId]
          : []
        : buildPinnedProviderResolveOrder(availableProviders, pinnedProviderId);
      // A remembered provider only moves to the front of the parallel race.
      // Passing it as pinnedProviderId would wait out that one provider first.
      const providerOrder = pinLastSuccessfulProvider(
        stableOrder,
        options?.manual || pinnedProviderId
          ? undefined
          : readLastSuccessfulProvider(lookupKeyFor(input)),
      );
      const lookupKey = buildSourceLookupKey({
        lookupKey: lookupKeyFor(input),
        providerOrder: stableOrder,
        pinnedProviderId,
      });
      holdLookup(lookupKey);

      const reportItem = (patch: SourceLookupItemPatch) => {
        if (runId !== runIdRef.current) {
          return;
        }
        setItems((current) =>
          current.map((item) =>
            item.providerId === patch.providerId && patch.payload
              ? {
                  ...item,
                  quality:
                    [
                      ...new Set(
                        patch.payload.qualities?.map(
                          (quality) => quality.label,
                        ),
                      ),
                    ]
                      .filter(Boolean)
                      .join(" / ") || undefined,
                }
              : item,
          ),
        );
        patchItem(patch.providerId, {
          status: patch.status,
          error: patch.error,
        });
        if (patch.status === "pending") {
          setActiveProviderId(patch.providerId);
        }
      };

      const commitWinner = (
        winner: SourceLookupWinner,
        key: string,
        cached: boolean,
        pinned: string | undefined,
        sourceInput: TInput,
      ) => {
        logSourceResolveTelemetry({
          type: "winner_committed",
          providerId: winner.providerId,
          cached,
          lookupKey: key,
        });
        rememberLastSuccessfulProvider(
          lookupKeyFor(sourceInput),
          winner.providerId,
        );
        const mapped = mapResult(winner.payload);
        setResult(mapped);
        setManifest(toPlayableManifestFromScrape(mapped));
        setStatus("playing");
        setError(null);
        setActiveProviderId(winner.providerId);
        retainedPlaybackRef.current = null;
        setPlaybackRevision((revision) => revision + 1);
        resultSourceRef.current = {
          runId,
          input: sourceInput,
          providerId: winner.providerId,
          lookupKey: key,
          cached,
          resolvedAt: Date.now(),
          pinnedProviderId: pinned,
        };
        holdLookup(key);

        setItems((current) =>
          current.map((item) => {
            if (item.providerId === winner.providerId) {
              return {
                ...item,
                status: "success" as ScrapeItemStatus,
                quality:
                  [
                    ...new Set(
                      winner.payload.qualities?.map((quality) => quality.label),
                    ),
                  ]
                    .filter(Boolean)
                    .join(" / ") || undefined,
              };
            }
            if (item.status === "pending") {
              return { ...item, status: "skipped" as ScrapeItemStatus };
            }
            return item;
          }),
        );

        if (winner.subtitlesDeferred) {
          void loadDeferredSubtitles(
            runId,
            sourceInput,
            options?.fresh ? null : key,
            winner,
            controller.signal,
          );
        }
      };

      const displayOrder = options?.refreshProviderId
        ? [...providerOrder, options.refreshProviderId]
        : options?.manual
          ? availableProviders
          : providerOrder;
      setItems(
        initialOverlayItems(displayOrder, providerLabels).map((item) =>
          pinnedProviderId && item.providerId === pinnedProviderId
            ? { ...item, status: "pending" as const }
            : item,
        ),
      );
      setStatus("scraping");
      setError(null);
      if (!retainedPlaybackRef.current || pinnedProviderId) {
        // Keep the previous source metadata available for restoration. Its
        // older run ID prevents player errors from cancelling the new request.
        if (!retainedPlaybackRef.current) resultSourceRef.current = null;
        setResult(null);
        setManifest(null);
      }
      setActiveProviderId(pinnedProviderId ?? providerOrder[0] ?? null);

      const lookup = async (key: string, run: SourceLookupRunner) => {
        if (options?.fresh) {
          lookupCache.evict(key);
          const winner = await run({
            signal: controller.signal,
            reportItem,
          }).catch(() => null);
          return { winner, cached: false };
        }
        return lookupCache.lookup(key, run, {
          signal: controller.signal,
          onItem: reportItem,
        });
      };
      let outcome = await lookup(
        lookupKey,
        createRunner(input, providerOrder, pinnedProviderId),
      );
      const refreshId = options?.refreshProviderId;
      if (
        !outcome.winner &&
        refreshId &&
        runId === runIdRef.current &&
        !controller.signal.aborted
      ) {
        playbackRecoveryRef.current.refreshed.add(refreshId);
        outcome = await lookup(
          lookupKey,
          createRunner(input, [refreshId], refreshId),
        );
      }

      if (runId !== runIdRef.current) {
        if (outcome.winner) {
          logSourceResolveTelemetry({
            type: "stale_run_discarded",
            providerId: outcome.winner.providerId,
            runId,
          });
        }
        return;
      }

      if (outcome.winner) {
        commitWinner(
          outcome.winner,
          lookupKey,
          outcome.cached,
          pinnedProviderId,
          input,
        );
        if (options?.manual && pinnedProviderId) {
          const lang = requestedTmdbAudioLanguage(
            buildScrapeBody(input, pinnedProviderId),
          );
          if (
            lang &&
            scrapeAudioMatch(outcome.winner.payload, lang) === "different"
          ) {
            const name = providerLabels[pinnedProviderId] ?? pinnedProviderId;
            onProviderNotice?.(
              lang === "en"
                ? `${name} did not report English audio.`
                : `${name} did not report the requested audio language.`,
            );
          }
        }
        return;
      }

      if (options?.manual && options.pinnedProviderId) {
        const name =
          providerLabels[options.pinnedProviderId] ?? options.pinnedProviderId;
        const message = `${name} couldn't start. Try it again or choose another server.`;
        onProviderNotice?.(message);
        if (restoreRetainedPlayback()) return;
        resultSourceRef.current = null;
        setStatus("error");
        setError(message);
        return;
      }

      // Every provider failed for the requested audio (e.g. a title that was
      // never dubbed) — retry the whole chain with the fallback input before
      // reporting that no source was found.
      const fallbackInput = lookupFallbackFor?.(input) ?? null;
      if (fallbackInput) {
        const fallbackOrder = buildPinnedProviderResolveOrder(
          providerOrderFor(fallbackInput).filter(
            (providerId) => !failedProviders.has(providerId),
          ),
        );
        const fallbackLookupKey = buildSourceLookupKey({
          lookupKey: lookupKeyFor(fallbackInput),
          providerOrder: fallbackOrder,
        });
        setItems(initialOverlayItems(fallbackOrder, providerLabels));
        setActiveProviderId(fallbackOrder[0] ?? null);
        const fallbackOutcome = await lookup(
          fallbackLookupKey,
          createRunner(fallbackInput, fallbackOrder),
        );
        if (runId !== runIdRef.current) {
          return;
        }
        if (fallbackOutcome.winner) {
          commitWinner(
            fallbackOutcome.winner,
            fallbackLookupKey,
            fallbackOutcome.cached,
            undefined,
            fallbackInput,
          );
          return;
        }
      }

      if (restoreRetainedPlayback()) {
        return;
      }

      resultSourceRef.current = null;
      setStatus("error");
      setError(allFailedError);
      setResult(null);
      setManifest(null);
      onAllProvidersFailed?.();
    },
    [
      allFailedError,
      buildScrapeBody,
      createRunner,
      loadDeferredSubtitles,
      lookupCache,
      holdLookup,
      lookupFallbackFor,
      lookupKeyFor,
      mapResult,
      episodeKeyFor,
      onAllProvidersFailed,
      onProviderNotice,
      patchItem,
      providerLabels,
      providerOrderFor,
      restoreRetainedPlayback,
      stopRace,
    ],
  );

  const startScraping = useCallback(
    (input: TInput) => {
      void startResolve(input);
    },
    [startResolve],
  );

  const switchToProvider = useCallback(
    (input: TInput, providerId: string) => {
      void startResolve(input, {
        pinnedProviderId: providerId,
        fresh: true,
        manual: true,
      });
    },
    [startResolve],
  );

  const resumeScraping = useCallback(
    (input: TInput, fromProviderId?: string) => {
      void startResolve(input, {
        pinnedProviderId: fromProviderId,
        fresh: true,
      });
    },
    [startResolve],
  );

  const retryAllScraping = useCallback(
    (input: TInput) => {
      void startResolve(input, { fresh: true, retain: false });
    },
    [startResolve],
  );

  const isDiscoveryStale = useCallback(() => {
    const source = resultSourceRef.current;
    if (!source || discoveryHeldRef.current) return false;
    return Date.now() - source.resolvedAt > SOURCE_LOOKUP_CACHE_TTL_MS;
  }, []);

  const retainDiscovery = useCallback(() => {
    discoveryHeldRef.current = true;
    const key = resultSourceRef.current?.lookupKey;
    if (key) holdLookup(key);
    return () => {
      discoveryHeldRef.current = false;
      heldLookupRef.current?.release();
      heldLookupRef.current = null;
    };
  }, [holdLookup]);

  const prefetch = useCallback(
    (input: TInput): PlaybackPrefetchHandle => {
      const providerOrder = buildPinnedProviderResolveOrder(
        providerOrderFor(input),
      );
      const lookupKey = buildSourceLookupKey({
        lookupKey: lookupKeyFor(input),
        providerOrder,
      });
      const controller = new AbortController();
      const done = lookupCache
        .lookup(lookupKey, createRunner(input, providerOrder), {
          signal: controller.signal,
        })
        .then((outcome) => {
          if (outcome.winner) holdLookup(lookupKey);
          return outcome.winner?.payload ?? null;
        });
      return { done, cancel: () => controller.abort() };
    },
    [createRunner, holdLookup, lookupCache, lookupKeyFor, providerOrderFor],
  );

  const evictCurrentResult = useCallback(() => {
    const source = resultSourceRef.current;
    if (source) {
      lookupCache.evict(source.lookupKey);
    }
  }, [lookupCache]);

  /** a cached stream may have expired upstream; retry once with a fresh lookup. */
  const recoverCachedStartFailure = useCallback(
    (input: TInput): boolean => {
      const source = resultSourceRef.current;
      if (!source?.cached || episodeKeyRef.current !== episodeKeyFor(input)) {
        return false;
      }
      lookupCache.evict(source.lookupKey);
      void startResolve(input, {
        pinnedProviderId: source.pinnedProviderId,
        fresh: true,
        retain: false,
      });
      return true;
    },
    [episodeKeyFor, lookupCache, startResolve],
  );

  /** Exclude failed winners. Proxy providers get one refresh if alternatives miss. */
  const recoverPlaybackFailure = useCallback(
    (input: TInput): boolean => {
      const source = resultSourceRef.current;
      if (
        !source ||
        source.runId !== runIdRef.current ||
        episodeKeyRef.current !== episodeKeyFor(input)
      ) {
        return false;
      }

      const recovery = playbackRecoveryRef.current;
      const refresh =
        source.providerId !== "direct" &&
        !recovery.refreshed.has(source.providerId);
      recovery.failed.add(source.providerId);
      lookupCache.evict(source.lookupKey);
      // Invalidate synchronously: duplicate fatal/stall events must not cancel
      // the recovery lookup or spend another provider's refresh budget.
      resultSourceRef.current = null;
      void startResolve(source.input, {
        refreshProviderId: refresh ? source.providerId : undefined,
        fresh: true,
        retain: false,
        recoveringPlayback: true,
      });
      return true;
    },
    [episodeKeyFor, lookupCache, startResolve],
  );

  const reportPlaybackFailure = useCallback(
    (message: string) => {
      runIdRef.current += 1;
      stopRace();
      retainedPlaybackRef.current = null;
      resultSourceRef.current = null;
      setStatus("error");
      setError(message);
      setResult(null);
      setManifest(null);
    },
    [stopRace],
  );

  const stopScraping = useCallback(() => {
    runIdRef.current += 1;
    stopRace();
    retainedPlaybackRef.current = null;
    resultSourceRef.current = null;
    episodeKeyRef.current = null;
    setEpisodeKey(null);
    setStatus("idle");
    setActiveProviderId(null);
    setResult(null);
    setManifest(null);
    setError(null);
    setItems([]);
  }, [stopRace]);

  useEffect(
    () => () => {
      stopScraping();
    },
    [stopScraping],
  );

  return {
    items,
    status,
    activeProviderId,
    result,
    manifest,
    error,
    episodeKey,
    playbackRevision,
    startScraping,
    resumeScraping,
    switchToProvider,
    retryAllScraping,
    isDiscoveryStale,
    retainDiscovery,
    stopScraping,
    prefetch,
    evictCurrentResult,
    recoverCachedStartFailure,
    recoverPlaybackFailure,
    reportPlaybackFailure,
    mediaKeyFor,
  };
}
