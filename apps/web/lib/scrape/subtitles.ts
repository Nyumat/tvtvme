import { scrapeFetchText } from "./fetch";
import { anyAbortSignal, throwIfScrapeAborted } from "./abort";
import { dedupeSubtitles } from "./linked-config";
import { SUB1X2_SUBTITLE_ORIGIN } from "./subtitle-origin";
import {
  scrapeMediaKeyFor,
  type ScrapeMediaInput,
  type ScrapeSubtitle,
} from "./types";

export { SUB1X2_SUBTITLE_ORIGIN };

/** TMDB-indexed softsub catalog used by VidRock's player (sub.vdrk.site). */
export const VDRK_CATALOG_SUBTITLE_ORIGIN = "https://sub.vdrk.site";
export const VDRK_CATALOG_SUBTITLE_REFERER = "https://vidrock.net/";

type Sub1x2SubtitleEntry = {
  label?: string;
  language?: string;
  url?: string;
  /** sub1x2 marks entries it failed to fetch/convert — those URLs 404. */
  status?: string;
};

type VdrkCatalogSubtitleEntry = {
  label?: string;
  language?: string;
  lang?: string;
  url?: string;
  file?: string;
};

export const buildSub1x2SubtitleApiUrl = (input: ScrapeMediaInput): string => {
  if (input.mediaType === "movie") {
    return `${SUB1X2_SUBTITLE_ORIGIN}/api/movie/${input.tmdbId}`;
  }

  return `${SUB1X2_SUBTITLE_ORIGIN}/api/tv/${input.tmdbId}/${input.seasonNumber ?? 1}/${input.episodeNumber ?? 1}`;
};

export const buildVdrkCatalogSubtitleApiUrl = (
  input: ScrapeMediaInput,
): string => {
  if (input.mediaType === "movie") {
    return `${VDRK_CATALOG_SUBTITLE_ORIGIN}/v1/movie/${input.tmdbId}`;
  }

  return `${VDRK_CATALOG_SUBTITLE_ORIGIN}/v1/tv/${input.tmdbId}/${input.seasonNumber ?? 1}/${input.episodeNumber ?? 1}`;
};

export const resolveSub1x2SubtitleUrl = (
  relativeOrAbsolute: string,
): string => {
  if (relativeOrAbsolute.startsWith("http")) {
    return relativeOrAbsolute;
  }

  return `${SUB1X2_SUBTITLE_ORIGIN}${relativeOrAbsolute.startsWith("/") ? relativeOrAbsolute : `/${relativeOrAbsolute}`}`;
};

const normalizeWttSubtitleUrl = (url: string): string =>
  url.replace(/\.wtt(?=[?#]|$)/i, ".vtt");

const subtitleFormatFromUrl = (url: string): ScrapeSubtitle["format"] => {
  if (/\.ass(?:[?#]|$)/i.test(url)) {
    return "ass";
  }

  if (/\.srt(?:[?#]|$)/i.test(url)) {
    return "srt";
  }

  // Treat `.wtt` as a `.vtt` typo from upstream catalogs.
  if (/\.wtt(?:[?#]|$)/i.test(url)) {
    return "vtt";
  }

  return "vtt";
};

export const parseSub1x2SubtitleEntries = (
  payload: unknown,
): ScrapeSubtitle[] => {
  if (!Array.isArray(payload)) {
    return [];
  }

  return payload.flatMap((entry: Sub1x2SubtitleEntry) => {
    if (
      !entry ||
      typeof entry !== "object" ||
      typeof entry.url !== "string" ||
      [entry.label, entry.language].some(
        (value) => value !== undefined && typeof value !== "string",
      )
    ) {
      return [];
    }

    // sub1x2 explicitly marks entries it failed to fetch/convert with
    // status:"failed" — those files don't exist (verified: 42/44 404 for
    // tv/125988/1/1). Only "cached" entries are fetchable.
    if (entry.status !== undefined && entry.status !== "cached") {
      return [];
    }

    const trimmed = entry.url.trim();
    if (!trimmed) {
      return [];
    }

    const resolved = normalizeWttSubtitleUrl(resolveSub1x2SubtitleUrl(trimmed));
    if (!/\.(?:vtt|srt|ass)(?:[?#]|$)/i.test(resolved)) {
      return [];
    }

    return [
      {
        lang: entry.label ?? entry.language ?? "und",
        url: resolved,
        format: subtitleFormatFromUrl(resolved),
      },
    ];
  });
};

const normalizeVdrkCatalogSubtitleEntry = (
  entry: VdrkCatalogSubtitleEntry,
  fallbackLang?: string,
): ScrapeSubtitle | null => {
  if (
    !entry ||
    typeof entry !== "object" ||
    [entry.label, entry.language, entry.lang].some(
      (value) => value !== undefined && typeof value !== "string",
    )
  )
    return null;
  const rawUrl = entry.file ?? entry.url;
  if (typeof rawUrl !== "string" || !/^https?:\/\//i.test(rawUrl)) {
    return null;
  }

  const url = normalizeWttSubtitleUrl(rawUrl);

  const lang =
    entry.label ?? entry.language ?? entry.lang ?? fallbackLang ?? "und";

  return {
    lang,
    url,
    format: subtitleFormatFromUrl(url),
    referer: VDRK_CATALOG_SUBTITLE_REFERER,
  };
};

export const parseVdrkCatalogSubtitleEntries = (
  payload: unknown,
): ScrapeSubtitle[] => {
  const fromRows = (rows: VdrkCatalogSubtitleEntry[], fallbackLang?: string) =>
    rows.flatMap((entry) => {
      const track = normalizeVdrkCatalogSubtitleEntry(entry, fallbackLang);
      return track ? [track] : [];
    });

  if (Array.isArray(payload)) {
    return fromRows(payload);
  }

  if (!payload || typeof payload !== "object") {
    return [];
  }

  const record = payload as Record<string, unknown>;
  for (const key of ["subtitles", "data", "results", "items", "list"]) {
    const nested = record[key];
    if (Array.isArray(nested)) {
      return fromRows(nested as VdrkCatalogSubtitleEntry[]);
    }
  }

  return Object.entries(record).flatMap(([key, value]) => {
    if (!value || typeof value !== "object") {
      return [];
    }

    const track = normalizeVdrkCatalogSubtitleEntry(
      value as VdrkCatalogSubtitleEntry,
      key,
    );
    return track ? [track] : [];
  });
};

export const SUBTITLE_CATALOG_TIMEOUT_MS = 8_000;
export const SUBTITLE_CATALOG_MAX_BYTES = 1_048_576;
export type SubtitleCatalogProvider = "sub1x2" | "vidrock";
export type SubtitleProviderOutcome = {
  provider: SubtitleCatalogProvider;
  status: "available" | "empty" | "failed" | "cancelled";
  reason?: "http" | "invalid_payload" | "timeout" | "network" | "cancelled";
};
export type SubtitleDiscoveryResult = {
  status: "available" | "partial" | "unavailable" | "failed" | "cancelled";
  subtitles: ScrapeSubtitle[];
  providers: SubtitleProviderOutcome[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const validRows = (value: unknown): boolean =>
  Array.isArray(value) && value.every(isRecord);
const languageForLabel = (label: string): string => {
  const base = label
    .trim()
    .replace(/(?:\s+(?:hi|sdh))?\s*\d+$/i, "")
    .replace(/\s+(?:hi|sdh)$/i, "")
    .trim();
  if (/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(base)) return base.toLowerCase();
  const languages: Record<string, string> = {
    english: "en",
    spanish: "es",
    french: "fr",
    german: "de",
    arabic: "ar",
    portuguese: "pt",
    italian: "it",
    russian: "ru",
    japanese: "ja",
    korean: "ko",
    chinese: "zh",
    czech: "cs",
    croatian: "hr",
    danish: "da",
    slovak: "sk",
    dutch: "nl",
    polish: "pl",
    turkish: "tr",
    hindi: "hi",
    swedish: "sv",
    norwegian: "no",
    finnish: "fi",
    greek: "el",
    hebrew: "he",
    romanian: "ro",
    indonesian: "id",
    vietnamese: "vi",
    thai: "th",
    ukrainian: "uk",
  };
  return languages[base.toLowerCase()] ?? "und";
};

async function fetchCatalog(
  input: ScrapeMediaInput,
  provider: SubtitleCatalogProvider,
): Promise<{
  outcome: SubtitleProviderOutcome;
  subtitles: ScrapeSubtitle[];
}> {
  const timeout = AbortSignal.timeout(SUBTITLE_CATALOG_TIMEOUT_MS);
  const signal = input.signal ? anyAbortSignal(input.signal, timeout) : timeout;
  try {
    throwIfScrapeAborted(signal);
    const response = await scrapeFetchText(
      provider === "sub1x2"
        ? buildSub1x2SubtitleApiUrl(input)
        : buildVdrkCatalogSubtitleApiUrl(input),
      provider === "sub1x2"
        ? { Accept: "application/json" }
        : {
            Accept: "application/json",
            Referer: VDRK_CATALOG_SUBTITLE_REFERER,
            Origin: VDRK_CATALOG_SUBTITLE_REFERER.replace(/\/$/, ""),
          },
      {
        signal,
        timeoutMs: SUBTITLE_CATALOG_TIMEOUT_MS,
        retryAttempts: 1,
        maxBytes: SUBTITLE_CATALOG_MAX_BYTES,
      },
    );
    throwIfScrapeAborted(signal);
    if (response.status !== 200)
      return {
        outcome: { provider, status: "failed", reason: "http" },
        subtitles: [],
      };
    let payload: unknown;
    try {
      payload = JSON.parse(response.text);
    } catch {
      return {
        outcome: { provider, status: "failed", reason: "invalid_payload" },
        subtitles: [],
      };
    }
    const shapeValid =
      provider === "sub1x2"
        ? validRows(payload)
        : validRows(payload) ||
          (isRecord(payload) &&
            Object.values(payload).every(
              (value) => isRecord(value) || validRows(value),
            ));
    if (!shapeValid)
      return {
        outcome: { provider, status: "failed", reason: "invalid_payload" },
        subtitles: [],
      };
    const subtitles = (
      provider === "sub1x2"
        ? parseSub1x2SubtitleEntries(payload)
        : parseVdrkCatalogSubtitleEntries(payload)
    ).map((track) => ({
      ...track,
      label: track.lang,
      language: languageForLabel(track.lang),
      provenance: provider,
      source: provider === "sub1x2" ? "Sub1x2" : "VidRock",
      hearingImpaired: /\b(?:hi|sdh)\d*\b/i.test(track.lang),
      timeline: "unknown" as const,
    }));
    return {
      outcome: { provider, status: subtitles.length ? "available" : "empty" },
      subtitles,
    };
  } catch {
    const cancelled = input.signal?.aborted === true;
    return {
      outcome: {
        provider,
        status: cancelled ? "cancelled" : "failed",
        reason: cancelled
          ? "cancelled"
          : timeout.aborted
            ? "timeout"
            : "network",
      },
      subtitles: [],
    };
  }
}

export async function fetchSub1x2Subtitles(
  input: ScrapeMediaInput,
): Promise<ScrapeSubtitle[]> {
  return (await fetchCatalog(input, "sub1x2")).subtitles;
}
export async function fetchVdrkCatalogSubtitles(
  input: ScrapeMediaInput,
): Promise<ScrapeSubtitle[]> {
  return (await fetchCatalog(input, "vidrock")).subtitles;
}
export const SUBTITLE_DISCOVERY_CACHE_TTL_MS = 300_000;
export const SUBTITLE_DISCOVERY_EMPTY_CACHE_TTL_MS = 30_000;
export const SUBTITLE_DISCOVERY_CACHE_MAX_ENTRIES = 64;
const discoveryCache = new Map<
  string,
  { expiresAt: number; result: SubtitleDiscoveryResult }
>();
export const clearSubtitleDiscoveryCache = (): void => discoveryCache.clear();
const copyDiscovery = (
  result: SubtitleDiscoveryResult,
): SubtitleDiscoveryResult => ({
  ...result,
  subtitles: result.subtitles.map((track) => ({ ...track })),
  providers: result.providers.map((provider) => ({ ...provider })),
});
export async function discoverScrapeSubtitles(
  input: ScrapeMediaInput,
): Promise<SubtitleDiscoveryResult> {
  if (input.signal?.aborted)
    return { status: "cancelled", subtitles: [], providers: [] };
  const key = scrapeMediaKeyFor(input);
  const cached = discoveryCache.get(key);
  if (cached && cached.expiresAt > Date.now())
    return copyDiscovery(cached.result);
  discoveryCache.delete(key);
  const results = await Promise.all([
    fetchCatalog(input, "sub1x2"),
    fetchCatalog(input, "vidrock"),
  ]);
  const providers = results.map((result) => result.outcome);
  if (input.signal?.aborted)
    return { status: "cancelled", subtitles: [], providers };
  const subtitles = dedupeSubtitles(
    results.flatMap((result) => result.subtitles),
  );
  const failed = providers.some((provider) => provider.status === "failed");
  const result: SubtitleDiscoveryResult = {
    status: subtitles.length
      ? failed
        ? "partial"
        : "available"
      : failed
        ? "failed"
        : "unavailable",
    subtitles,
    providers,
  };
  // Failed, partial and aborted discovery never poison the cache or suppress retry.
  if (result.status === "available" || result.status === "unavailable") {
    discoveryCache.set(key, {
      expiresAt:
        Date.now() +
        (result.status === "available"
          ? SUBTITLE_DISCOVERY_CACHE_TTL_MS
          : SUBTITLE_DISCOVERY_EMPTY_CACHE_TTL_MS),
      result: copyDiscovery(result),
    });
    while (discoveryCache.size > SUBTITLE_DISCOVERY_CACHE_MAX_ENTRIES) {
      const oldest = discoveryCache.keys().next().value;
      if (oldest !== undefined) discoveryCache.delete(oldest);
    }
  }
  return result;
}
/** Compatibility wrapper; discovery retains alternatives instead of discarding a catalog. */
export async function fetchScrapeFallbackSubtitles(
  input: ScrapeMediaInput,
): Promise<ScrapeSubtitle[]> {
  return (await discoverScrapeSubtitles(input)).subtitles;
}
