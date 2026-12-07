import { z } from "zod";
import {
  probeBrowserStream,
  type BrowserStreamProbeResult,
} from "@/lib/playback/browser-stream-probe";
import { fetchWithCapSession } from "@/lib/cap/client";
import type {
  SourceLookupItemPatch,
  SourceLookupRunner,
  SourceLookupWinner,
} from "@/lib/playback/source-lookup-cache";
import type { ScrapePlaybackPayload } from "@/lib/playback/to-playable-manifest";
import { anyAbortSignal } from "@/lib/scrape/abort";
import {
  getScrapeAttemptTimeoutMs,
  SCRAPE_LOOKUP_TIMEOUT_MS,
  SCRAPE_PINNED_LOOKUP_TIMEOUT_MS,
} from "@/lib/scrape/provider-race";
import { firstScoredOkInBatches } from "@/lib/scrape/race-first";
import {
  DEFAULT_PLAYBACK_PREFERENCES,
  getPayloadMaxQualityHeight,
  payloadHasEnglishAudio,
  payloadQualityIsCompetitive,
  scoreAnimeScrapePayload,
  type PlaybackPreferences,
} from "@/lib/playback/playback-preferences";
import type { ScrapeSubtitle } from "@/lib/scrape/types";
import { spokenLanguageCode } from "@/lib/scrape/spoken-audio";
import { looksLikeHeavyBrowserFile } from "@tvtvme/playback";

export type ScrapeApiResponse = {
  ok: boolean;
  providerId?: string;
  providerName?: string;
  playUrl?: string;
  streamKind?: "hls" | "dash" | "mp4";
  referer?: string;
  qualities?: ScrapePlaybackPayload["qualities"];
  subtitles?: ScrapePlaybackPayload["subtitles"];
  audioVersions?: ScrapePlaybackPayload["audioVersions"];
  nativeAudioTrackCount?: number;
  nativeSubtitleTrackCount?: number;
  maxVideoHeight?: number;
  defaultAudioLang?: string;
  audioLanguages?: string[];
  defaultHardSubLang?: string;
  preferredAudioLang?: string;
  directPlayback?: ScrapePlaybackPayload["directPlayback"];
  directFallbackUrl?: string;
  directStreamName?: string;
  directFileName?: string;
  subtitlesDeferred?: boolean;
  error?: string;
};

export type ScrapeRequester = (
  body: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<ScrapeApiResponse>;

export type ProviderLookupRequest = {
  providerOrder: readonly string[];
  pinnedProviderId?: string;
  buildBody: (providerId: string) => Record<string, unknown>;
  requestScrape?: ScrapeRequester;
  timeoutMsFor?: (providerId: string, pinned: boolean) => number;
  /** Drives quality/subtitle ranking; defaults to 1080p + English subs. */
  preferences?: PlaybackPreferences;
};

export const requestedTmdbAudioLanguage = (body: Record<string, unknown>) =>
  body.mediaKind === "tmdb" && typeof body.preferredAudioLang === "string"
    ? spokenLanguageCode(body.preferredAudioLang)
    : null;

export function scrapeAudioMatch(
  payload: ScrapePlaybackPayload,
  preferredLanguage: string,
): "matched" | "unknown" | "different" {
  const known = [
    payload.defaultAudioLang,
    ...(payload.audioLanguages ?? []),
    ...(payload.audioVersions ?? []).map((version) => version.lang),
  ].map(spokenLanguageCode);
  if (known.includes(preferredLanguage)) return "matched";
  if (!known.some(Boolean)) return "unknown";
  return "different";
}

const PLAYBACK_HEIGHT_FLOOR = "720p" as const;

/**
 * An unlabeled 720p proxy often returns in about a second. Vidrock's English
 * file for the same movie lands a few seconds later. Hold the race long
 * enough to take the English tag, then play the unlabeled file if none arrives.
 * The lookup budget is 15s, so this stays inside it.
 */
export const ENGLISH_SPOKEN_AUDIO_GRACE_MS = 7_500;

/**
 * `acceptWinner` stamps the requested language onto the payload for the player.
 * Qualifying checks must read the probed rendition, not that stamp.
 */
const probedAudioFields = new WeakMap<
  ScrapePlaybackPayload,
  Pick<
    ScrapePlaybackPayload,
    | "defaultAudioLang"
    | "preferredAudioLang"
    | "audioLanguages"
    | "audioVersions"
  >
>();

const qualifierAudioPayload = (
  payload: ScrapePlaybackPayload,
): ScrapePlaybackPayload => {
  const probed = probedAudioFields.get(payload);
  return probed ? { ...payload, ...probed } : payload;
};

const payloadHasSpokenLanguage = (payload: ScrapePlaybackPayload): boolean => {
  const labels = [
    payload.defaultAudioLang,
    payload.preferredAudioLang,
    ...(payload.audioLanguages ?? []),
    ...(payload.audioVersions ?? []).map((version) => version.lang),
  ];
  return labels.some((label) => spokenLanguageCode(label) !== null);
};

/**
 * 720p floor (cropped encodes count). A playlist with no resolution still
 * fails this check. Movie and TV prefer English when a spoken-language tag
 * exists. A proved file with no spoken-language tag can start: many proxies
 * ship a single rendition and never name the track. A non-English request
 * still has to match that language. Other anime lookups keep their sub/dub
 * request and are not forced onto an English dub.
 */
export const payloadQualifiesForPlayback = (
  payload: ScrapePlaybackPayload,
  body: Record<string, unknown>,
): boolean => {
  if (!payloadQualityIsCompetitive(payload, PLAYBACK_HEIGHT_FLOOR)) {
    return false;
  }
  // A 2160p label is not a file the browser can start. Leave the race open
  // for a proved proxy stream. Lighter Direct files still qualify.
  if (
    payload.providerId === "direct" &&
    looksLikeHeavyBrowserFile({
      name: payload.directStreamName ?? "",
      fileName: payload.directFileName,
    })
  ) {
    return false;
  }
  if (body.mediaKind !== "tmdb") {
    return animeAudioQualifies(payload, body);
  }
  const preferred = requestedTmdbAudioLanguage(body);
  const audioPayload = qualifierAudioPayload(payload);
  if (preferred && preferred !== "en") {
    const match = scrapeAudioMatch(audioPayload, preferred);
    return match === "matched" || match === "unknown";
  }
  if (!payloadHasSpokenLanguage(audioPayload)) {
    return true;
  }
  return payloadHasEnglishAudio(audioPayload);
};

/**
 * A proved 720p file in a known other language. It loses to English and to
 * an unlabeled file, and plays only when those never arrive.
 */
const englishRequestLastResort = (
  payload: ScrapePlaybackPayload,
  body: Record<string, unknown>,
): boolean => {
  if (requestedTmdbAudioLanguage(body) !== "en") return false;
  if (!payloadQualityIsCompetitive(payload, PLAYBACK_HEIGHT_FLOOR)) {
    return false;
  }
  if (
    payload.providerId === "direct" &&
    looksLikeHeavyBrowserFile({
      name: payload.directStreamName ?? "",
      fileName: payload.directFileName,
    })
  ) {
    return false;
  }
  const audioPayload = qualifierAudioPayload(payload);
  return (
    payloadHasSpokenLanguage(audioPayload) &&
    !payloadHasEnglishAudio(audioPayload)
  );
};

/**
 * The probe returned a URL and never recorded a height. A known 480p is not
 * this case. It waits behind every measured 720p stream and plays when they miss.
 */
const unmeasuredHeightLastResort = (
  payload: ScrapePlaybackPayload,
  body: Record<string, unknown>,
): boolean => {
  if (requestedTmdbAudioLanguage(body) !== "en") return false;
  if (getPayloadMaxQualityHeight(payload) > 0) return false;
  if (
    payload.providerId === "direct" &&
    looksLikeHeavyBrowserFile({
      name: payload.directStreamName ?? "",
      fileName: payload.directFileName,
    })
  ) {
    return false;
  }
  return true;
};

/** Any measured 720p file outranks an unmeasured URL, then audio breaks the tie. */
const MEASURED_HEIGHT_SCORE = 4;

/**
 * Anime sub stays Japanese when the rendition says so. Dub stays English.
 * A rendition with no spoken-language fields still qualifies: catalog
 * providers already fetched the requested translation.
 */
const animeAudioQualifies = (
  payload: ScrapePlaybackPayload,
  body: Record<string, unknown>,
): boolean => {
  const translation = body.translationType;
  if (translation !== "sub" && translation !== "dub") return true;
  const audioPayload = qualifierAudioPayload(payload);
  const labels = [
    audioPayload.defaultAudioLang,
    audioPayload.preferredAudioLang,
    ...(audioPayload.audioLanguages ?? []),
    ...(audioPayload.audioVersions ?? []).map((version) => version.lang),
  ];
  const codes = labels
    .map((label) => spokenLanguageCode(label))
    .filter((code): code is string => Boolean(code));
  if (codes.length === 0) return true;
  if (translation === "dub") return codes.includes("en");
  return codes.includes("ja") || !codes.includes("en");
};

export const scrapeApiToPayload = (
  data: ScrapeApiResponse,
): ScrapePlaybackPayload => ({
  providerId: data.providerId ?? "",
  providerName: data.providerName ?? data.providerId ?? "",
  playUrl: data.playUrl ?? "",
  streamKind: data.streamKind,
  referer: data.referer,
  qualities: data.qualities,
  subtitles: data.subtitles,
  audioVersions: data.audioVersions,
  nativeAudioTrackCount: data.nativeAudioTrackCount,
  nativeSubtitleTrackCount: data.nativeSubtitleTrackCount,
  maxVideoHeight: data.maxVideoHeight,
  defaultAudioLang: data.defaultAudioLang,
  audioLanguages: data.audioLanguages,
  defaultHardSubLang: data.defaultHardSubLang,
  preferredAudioLang: data.preferredAudioLang,
  directPlayback: data.directPlayback,
  directFallbackUrl: data.directFallbackUrl,
  directStreamName: data.directStreamName,
  directFileName: data.directFileName,
});

/** Confirmed browser rejection. A click hits the same check, so do not retry it. */
export const STREAM_NOT_ACCESSIBLE_ERROR =
  "Stream is not accessible from this browser";
/**
 * The playability check did not finish. Hand the resolved URL to the player
 * rather than treating it as a dead source or repeating discovery.
 */
export const STREAM_PROBE_INCONCLUSIVE_ERROR = "Stream probe timed out";

const SOLO_RETRYABLE_SCRAPE_ERROR =
  /scrapeFetch failed|timed out|request failed|failed to fetch|econnreset|socket hang up|network error|\b429\b|\b502\b|\b503\b|\b504\b/i;

/**
 * Failures that often clear when the provider is attempted alone.
 * Missing-title and confirmed unplayable responses are not in this set.
 */
export function isSoloRetryableScrapeError(error: string | undefined): boolean {
  if (!error || error === STREAM_NOT_ACCESSIBLE_ERROR) return false;
  return SOLO_RETRYABLE_SCRAPE_ERROR.test(error);
}

const applyBrowserStreamProbe = async (
  data: ScrapeApiResponse,
  signal: AbortSignal,
): Promise<ScrapeApiResponse> => {
  if (
    !data.ok ||
    !data.playUrl?.startsWith("https://") ||
    data.providerId === "direct"
  ) {
    return data;
  }

  const probed: BrowserStreamProbeResult = await probeBrowserStream(
    data.playUrl,
    signal,
  );
  if (signal.aborted || probed === "playable") return data;
  if (probed === "rejected") {
    return {
      ok: false,
      providerId: data.providerId,
      error: STREAM_NOT_ACCESSIBLE_ERROR,
    };
  }
  return { ...data, ok: false, error: STREAM_PROBE_INCONCLUSIVE_ERROR };
};

const requestScrapeViaApi: ScrapeRequester = async (body, signal) => {
  const response = await fetchWithCapSession("/api/scrape", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const data = (await response.json()) as ScrapeApiResponse;
  return applyBrowserStreamProbe(data, signal);
};

export type DeferredSubtitleRequester = (
  body: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<ScrapeSubtitle[]>;

export const SUBTITLE_DISCOVERY_REQUEST_TIMEOUT_MS = 12_000;
export class SubtitleDiscoveryError extends Error {
  constructor(
    public readonly reason: "http" | "invalid_payload" | "failed",
    public readonly status?: number,
  ) {
    super(`Subtitle discovery ${reason}`);
    this.name = "SubtitleDiscoveryError";
  }
}
const deferredSubtitleSchema = z.object({
  lang: z.string().min(1).max(256),
  url: z.string().startsWith("/api/scrape/play/"),
  format: z.enum(["ass", "srt", "vtt"]).optional(),
  referer: z.string().optional(),
  source: z.string().optional(),
  label: z.string().optional(),
  language: z.string().optional(),
  provenance: z.enum(["sub1x2", "vidrock"]).optional(),
  hearingImpaired: z.boolean().optional(),
  timeline: z.enum(["unknown", "verified", "incompatible"]).optional(),
});
const deferredSubtitlesResponseSchema = z.object({
  ok: z.boolean(),
  status: z.enum([
    "available",
    "partial",
    "unavailable",
    "failed",
    "cancelled",
  ]),
  subtitles: z.array(deferredSubtitleSchema).max(10_000),
});
export const requestDeferredSubtitlesViaApi: DeferredSubtitleRequester = async (
  body,
  signal,
) => {
  const response = await fetchWithCapSession("/api/scrape/subtitles", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: anyAbortSignal(
      signal,
      AbortSignal.timeout(SUBTITLE_DISCOVERY_REQUEST_TIMEOUT_MS),
    ),
  });
  if (!response.ok) throw new SubtitleDiscoveryError("http", response.status);
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new SubtitleDiscoveryError("invalid_payload");
  }
  const parsed = deferredSubtitlesResponseSchema.safeParse(data);
  if (!parsed.success) throw new SubtitleDiscoveryError("invalid_payload");
  if (
    !parsed.data.ok ||
    parsed.data.status === "failed" ||
    parsed.data.status === "cancelled"
  )
    throw new SubtitleDiscoveryError("failed");
  return parsed.data.subtitles;
};

export const createProviderLookupRunner = ({
  providerOrder,
  pinnedProviderId,
  buildBody,
  requestScrape = requestScrapeViaApi,
  timeoutMsFor = getScrapeAttemptTimeoutMs,
  preferences = DEFAULT_PLAYBACK_PREFERENCES,
}: ProviderLookupRequest): SourceLookupRunner => {
  return async ({ signal: parentSignal, reportItem }) => {
    const budget = new AbortController();
    const timeoutId = setTimeout(
      () => budget.abort("timeout"),
      pinnedProviderId
        ? SCRAPE_PINNED_LOOKUP_TIMEOUT_MS
        : SCRAPE_LOOKUP_TIMEOUT_MS,
    );
    const signal = anyAbortSignal(parentSignal, budget.signal);
    try {
      const report = (patch: SourceLookupItemPatch) => {
        if (!signal.aborted) {
          reportItem(patch);
        }
      };
      /** Transport failures owed the same solo attempt a menu click runs. */
      const soloRetryIds = new Set<string>();

      const acceptWinner = (
        providerId: string,
        data: ScrapeApiResponse,
        body: Record<string, unknown>,
      ): SourceLookupWinner => {
        const payload = scrapeApiToPayload(data);
        probedAudioFields.set(payload, {
          defaultAudioLang: payload.defaultAudioLang,
          preferredAudioLang: payload.preferredAudioLang,
          audioLanguages: payload.audioLanguages,
          audioVersions: payload.audioVersions,
        });
        const language = requestedTmdbAudioLanguage(body);
        if (language) {
          payload.preferredAudioLang = language;
          const matchingVersion = payload.audioVersions?.find(
            (version) => spokenLanguageCode(version.lang) === language,
          );
          if (matchingVersion) payload.defaultAudioLang = matchingVersion.lang;
        }
        report({
          providerId,
          status: "success",
          payload,
        });
        return {
          providerId,
          payload,
          subtitlesDeferred: data.subtitlesDeferred === true,
        };
      };

      const attempt = async (
        providerId: string,
        pinned: boolean,
        attemptSignal: AbortSignal,
        solo: boolean,
      ): Promise<SourceLookupWinner | null> => {
        if (attemptSignal.aborted) {
          return null;
        }

        report({ providerId, status: "pending" });
        const timeoutController = new AbortController();
        const timeoutId = setTimeout(
          () => {
            timeoutController.abort("timeout");
          },
          timeoutMsFor(providerId, pinned),
        );

        const recordFailure = (error: string) => {
          // A parallel miss is not a confirmed failure. Retry it alone once,
          // which is the request a server-selector click already makes.
          if (!solo && isSoloRetryableScrapeError(error)) {
            soloRetryIds.add(providerId);
            return;
          }
          report({ providerId, status: "failure", error });
        };

        try {
          const body = buildBody(providerId);
          const data = await requestScrape(
            body,
            anyAbortSignal(attemptSignal, timeoutController.signal),
          );
          if (attemptSignal.aborted) {
            return null;
          }
          const playable =
            data.ok && data.playUrl
              ? data
              : data.playUrl && data.error === STREAM_PROBE_INCONCLUSIVE_ERROR
                ? { ...data, ok: true as const }
                : null;
          if (playable?.playUrl) {
            const preview = scrapeApiToPayload(playable);
            if (
              payloadQualifiesForPlayback(preview, body) ||
              englishRequestLastResort(preview, body) ||
              unmeasuredHeightLastResort(preview, body)
            ) {
              return acceptWinner(providerId, playable, body);
            }
            recordFailure(
              payloadQualityIsCompetitive(preview, PLAYBACK_HEIGHT_FLOOR)
                ? "Audio does not match"
                : "Below 720p",
            );
            return null;
          }
          recordFailure(data.error ?? "Request failed");
          return null;
        } catch {
          if (attemptSignal.aborted) {
            return null;
          }
          recordFailure(
            timeoutController.signal.aborted ? "Timed out" : "Request failed",
          );
          return null;
        } finally {
          clearTimeout(timeoutId);
        }
      };

      const retrySoloFailures = async (
        order: readonly string[],
      ): Promise<SourceLookupWinner | null> => {
        const ids = order.filter((providerId) => soloRetryIds.has(providerId));
        soloRetryIds.clear();
        for (const providerId of ids) {
          if (signal.aborted) return null;
          const winner = await attempt(providerId, true, signal, true);
          if (
            winner &&
            payloadQualifiesForPlayback(winner.payload, buildBody(providerId))
          ) {
            return winner;
          }
        }
        return null;
      };

      const race = async (order: readonly string[], raceSignal = signal) => {
        if (order.length === 0) {
          return null;
        }
        const preferredLanguage = requestedTmdbAudioLanguage(
          buildBody(order[0]!),
        );
        const waitForEnglish = preferredLanguage === "en";
        const audioMatchRank = (payload: ScrapePlaybackPayload) => {
          if (!preferredLanguage) return 0;
          const match = scrapeAudioMatch(
            qualifierAudioPayload(payload),
            preferredLanguage,
          );
          return match === "matched" ? 2 : match === "unknown" ? 1 : 0;
        };
        const winner = await firstScoredOkInBatches(
          order,
          (providerId, attemptSignal) =>
            attempt(providerId, false, attemptSignal, false),
          order.length,
          {
            signal: raceSignal,
            keepBestOnAbort: true,
            // English settles now. An unlabeled qualifier stays a fallback
            // until the grace ends or every provider has finished.
            settleOnQualifier: !waitForEnglish,
            upgradeGraceMs: waitForEnglish
              ? ENGLISH_SPOKEN_AUDIO_GRACE_MS
              : undefined,
            score: ({ payload }) => {
              const scored = scoreAnimeScrapePayload(payload, preferences);
              const measured = payloadQualityIsCompetitive(
                payload,
                PLAYBACK_HEIGHT_FLOOR,
              )
                ? MEASURED_HEIGHT_SCORE
                : 0;
              // Measured height outranks a missing height. Audio stays decisive inside a tier.
              return (
                measured + audioMatchRank(payload) + Math.atan(scored) / Math.PI
              );
            },
            startsUpgradeGrace: (candidate) =>
              payloadQualityIsCompetitive(
                candidate.payload,
                PLAYBACK_HEIGHT_FLOOR,
              ),
            isGoodEnough: (candidate) => {
              const playbackBody = buildBody(String(candidate.providerId));
              if (
                !payloadQualifiesForPlayback(candidate.payload, playbackBody)
              ) {
                return false;
              }
              if (!waitForEnglish) return true;
              return payloadHasEnglishAudio(
                qualifierAudioPayload(candidate.payload),
              );
            },
          },
        );
        return winner?.value ?? null;
      };

      const raceWithDirectFallback = async (order: readonly string[]) => {
        if (
          order.length > 0 &&
          requestedTmdbAudioLanguage(buildBody(order[0]!)) === "en"
        ) {
          return race(order);
        }
        const proxies = order.filter((providerId) => providerId !== "direct");
        if (!order.includes("direct") || proxies.length === 0) {
          return race(order);
        }

        // Direct resolves a file before the browser has opened it. Discover it
        // in parallel, but let the proxy race settle independently.
        const directController = new AbortController();
        const direct = race(
          ["direct"],
          anyAbortSignal(signal, directController.signal),
        );
        try {
          return (await race(proxies)) ?? (await direct);
        } finally {
          directController.abort();
        }
      };

      if (!pinnedProviderId) {
        const raced = await raceWithDirectFallback(providerOrder);
        if (raced || signal.aborted) return raced;
        return await retrySoloFailures(providerOrder);
      }

      // A menu click is one provider, alone. It still has to clear the floor.
      const pinned = await attempt(pinnedProviderId, true, signal, true);
      if (signal.aborted) return null;
      if (pinned) return pinned;
      const rest = providerOrder.filter(
        (providerId) => providerId !== pinnedProviderId,
      );
      const raced = await raceWithDirectFallback(rest);
      if (raced || signal.aborted) return raced;
      return await retrySoloFailures(rest);
    } finally {
      clearTimeout(timeoutId);
    }
  };
};
