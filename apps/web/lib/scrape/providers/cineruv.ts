import "server-only";

import { scrapeFetch } from "../fetch";
import { probeScrapePlaybackPath } from "../playback-probe";
import { firstOkInBatches } from "../race-first";
import { pickSpokenAudioVersions, spokenLanguageCode } from "../spoken-audio";
import type { StreamKind } from "../stream-url-patterns";
import type {
  ScrapeMediaInput,
  ScrapeQuality,
  ScrapeResult,
  ScrapeSubtitle,
} from "../types";

/** MovieNerds serves the same JSON API. It is a host fallback, not a second race entry. */
export const CINERUV_HOSTS = [
  {
    apiOrigin: "https://api.cineruv.website",
    siteOrigin: "https://cineruv.website",
  },
  {
    apiOrigin: "https://api.movenerds.space",
    siteOrigin: "https://movenerds.space",
  },
] as const;

export type CineruvHost = (typeof CINERUV_HOSTS)[number];

const API_TIMEOUT_MS = 10_000;

const ISO639_2_TO_1: Record<string, string> = {
  ara: "ar",
  chi: "zh",
  ces: "cs",
  dan: "da",
  deu: "de",
  ell: "el",
  eng: "en",
  fin: "fi",
  fra: "fr",
  fre: "fr",
  ger: "de",
  heb: "he",
  hin: "hi",
  hun: "hu",
  ind: "id",
  ita: "it",
  jpn: "ja",
  kor: "ko",
  nld: "nl",
  nor: "no",
  pol: "pl",
  por: "pt",
  ron: "ro",
  rus: "ru",
  slk: "sk",
  spa: "es",
  swe: "sv",
  tha: "th",
  tur: "tr",
  ukr: "uk",
  vie: "vi",
  zho: "zh",
};

export type CineruvSource = {
  id?: string;
  name?: string;
  url?: string;
  type?: string;
  quality?: string;
  /** Spoken audio label from the API. Not a subtitle language. */
  language?: string;
};

export type CineruvSubtitleRow = {
  label?: string;
  language?: string;
  lang?: string;
  url?: string;
};

type CineruvStreamPayload = {
  success?: boolean;
  primarySources?: CineruvSource[];
  allProviders?: Record<string, CineruvSource[] | undefined>;
  subtitles?: CineruvSubtitleRow[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export const cineruvSiteHeaders = (
  siteOrigin: string,
): Record<string, string> => ({
  Accept: "application/json",
  Origin: siteOrigin,
  Referer: `${siteOrigin}/`,
});

export const buildCineruvStreamUrl = (
  apiOrigin: string,
  input: Pick<
    ScrapeMediaInput,
    "mediaType" | "tmdbId" | "seasonNumber" | "episodeNumber"
  >,
): string => {
  const url = new URL("/api/stream", apiOrigin);
  url.searchParams.set("tmdbId", String(input.tmdbId));
  url.searchParams.set("type", input.mediaType);
  if (input.mediaType === "tv") {
    url.searchParams.set("season", String(input.seasonNumber ?? 1));
    url.searchParams.set("episode", String(input.episodeNumber ?? 1));
  }
  return url.toString();
};

export const buildCineruvSubtitleUrl = (
  apiOrigin: string,
  input: Pick<
    ScrapeMediaInput,
    "mediaType" | "tmdbId" | "seasonNumber" | "episodeNumber"
  >,
): string => {
  const url = new URL("/api/subtitles", apiOrigin);
  url.searchParams.set("tmdbId", String(input.tmdbId));
  url.searchParams.set("type", input.mediaType);
  if (input.mediaType === "tv") {
    url.searchParams.set("season", String(input.seasonNumber ?? 1));
    url.searchParams.set("episode", String(input.episodeNumber ?? 1));
  }
  return url.toString();
};

const httpUrl = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  return trimmed;
};

export const cineruvSourceKind = (source: CineruvSource): StreamKind | null => {
  const type = source.type?.trim().toLowerCase() ?? "";
  const url = source.url ?? "";
  if (type === "embed" || type === "iframe") return null;
  if (type === "mp4" || /\.mp4(?:[?#]|$)/i.test(url)) return "mp4";
  if (type === "dash" || /\.mpd(?:[?#]|$)/i.test(url)) return "dash";
  if (
    type === "hls" ||
    type === "file" ||
    type === "" ||
    /\.m3u8(?:[?#]|$)/i.test(url) ||
    /\/master\.m3u8/i.test(url)
  ) {
    return "hls";
  }
  return null;
};

const pushSource = (
  source: CineruvSource | undefined,
  seen: Set<string>,
  out: CineruvSource[],
) => {
  const url = httpUrl(source?.url);
  if (!source || !url || seen.has(url)) return;
  const normalized = { ...source, url };
  if (!cineruvSourceKind(normalized)) return;
  seen.add(url);
  out.push(normalized);
};

export const collectCineruvSources = (payload: unknown): CineruvSource[] => {
  if (!isRecord(payload)) return [];
  const body = payload as CineruvStreamPayload;
  if (body.success === false) return [];

  const seen = new Set<string>();
  const out: CineruvSource[] = [];
  for (const source of body.primarySources ?? []) {
    pushSource(source, seen, out);
  }

  const providers = body.allProviders;
  if (isRecord(providers)) {
    for (const list of Object.values(providers)) {
      if (!Array.isArray(list)) continue;
      for (const source of list) {
        pushSource(source, seen, out);
      }
    }
  }

  return out;
};

const subtitleLang = (row: CineruvSubtitleRow): string => {
  const raw = (row.language || row.lang || row.label || "und")
    .trim()
    .toLowerCase();
  return ISO639_2_TO_1[raw] ?? raw;
};

const subtitleFormat = (url: string): ScrapeSubtitle["format"] => {
  if (/vtt/i.test(url)) return "vtt";
  if (/srt/i.test(url)) return "srt";
  if (/ass/i.test(url)) return "ass";
  return undefined;
};

export const mapCineruvSubtitles = (
  rows: readonly CineruvSubtitleRow[] | undefined,
  referer: string,
): ScrapeSubtitle[] => {
  const seen = new Set<string>();
  const subtitles: ScrapeSubtitle[] = [];
  for (const row of rows ?? []) {
    const url = httpUrl(row.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const lang = subtitleLang(row);
    subtitles.push({
      label: row.label?.trim() || lang,
      language: lang,
      lang,
      url,
      referer,
      ...(subtitleFormat(url) ? { format: subtitleFormat(url) } : {}),
    });
  }
  return subtitles;
};

const cineruvSpokenLanguage = (source: CineruvSource): string | null =>
  spokenLanguageCode(source.language) ??
  spokenLanguageCode(source.name) ??
  spokenLanguageCode(source.quality);

const cineruvQualityRank = (quality: string | undefined): number => {
  const height = Number(quality?.match(/(\d{3,4})/)?.[1]);
  return height >= 144 && height <= 4320 ? height : 0;
};

const sourceLabel = (source: CineruvSource, index: number): string => {
  const name = source.name?.trim();
  const quality = source.quality?.trim();
  if (name && quality && !name.toLowerCase().includes(quality.toLowerCase())) {
    return `${name} ${quality}`;
  }
  return name || quality || `Source ${index + 1}`;
};

const mapQualities = (
  sources: readonly CineruvSource[],
  referer: string,
): ScrapeQuality[] =>
  sources.flatMap((source, index) => {
    const url = httpUrl(source.url);
    if (!url) return [];
    return [{ label: sourceLabel(source, index), url, referer }];
  });

const readJson = async (response: Response): Promise<unknown | null> => {
  try {
    return await response.json();
  } catch {
    return null;
  }
};

const scrapeHost = async (
  host: CineruvHost,
  input: ScrapeMediaInput,
): Promise<ScrapeResult | null> => {
  const providerId = "cineruv" as const;
  const response = await scrapeFetch(
    buildCineruvStreamUrl(host.apiOrigin, input),
    {
      headers: cineruvSiteHeaders(host.siteOrigin),
      timeoutMs: API_TIMEOUT_MS,
      retryAttempts: 1,
      signal: input.signal,
    },
  );

  if (!response.ok) {
    return {
      ok: false,
      providerId,
      error: `Cineruv API failed (${response.status})`,
    };
  }

  const payload = await readJson(response);
  const sources = collectCineruvSources(payload);
  if (sources.length === 0) {
    return {
      ok: false,
      providerId,
      error: "Cineruv returned no playable streams",
    };
  }

  const referer = `${host.siteOrigin}/`;
  const probeSource = (source: CineruvSource) => {
    const url = source.url;
    const kind = url ? cineruvSourceKind(source) : null;
    if (!url || !kind) return Promise.resolve(null);
    const measured: {
      maxVideoHeight?: number;
      audioLanguages?: string[];
    } = {};
    return probeScrapePlaybackPath({ url, referer }, kind, {
      signal: input.signal,
      measured,
    }).then((ok) => (ok ? { url, measured } : null));
  };
  const english = sources.filter(
    (source) => cineruvSpokenLanguage(source) === "en",
  );
  const others = sources.filter(
    (source) => cineruvSpokenLanguage(source) !== "en",
  );
  // English is its own race. A faster Hindi or unlabeled file cannot finish first.
  const winner =
    english.length > 0 && others.length > 0
      ? ((await firstOkInBatches(english, probeSource, 2, {
          signal: input.signal,
        })) ??
        (await firstOkInBatches(others, probeSource, 2, {
          signal: input.signal,
        })))
      : await firstOkInBatches(sources, probeSource, 2, {
          signal: input.signal,
        });

  if (!winner) {
    return {
      ok: false,
      providerId,
      error: "Cineruv streams failed playback probe",
    };
  }

  const proved = winner.value;
  const winnerLang = cineruvSpokenLanguage(winner.item);

  // Inline rows only. A host subtitle request waits up to 4s and blocks playback.
  // The client loads tracks after start through the subtitle API.
  const subtitles = mapCineruvSubtitles(
    isRecord(payload)
      ? (payload.subtitles as CineruvSubtitleRow[] | undefined)
      : undefined,
    referer,
  );
  const playbackSources =
    winnerLang == null
      ? sources
      : sources.filter(
          (source) => cineruvSpokenLanguage(source) === winnerLang,
        );
  const qualities = mapQualities(playbackSources, referer);
  const audioVersions = pickSpokenAudioVersions(
    sources.map((source) => ({
      language: cineruvSpokenLanguage(source),
      url: source.url ?? "",
      rank: cineruvQualityRank(source.quality),
    })),
    { language: winnerLang, url: proved.url },
  );
  const defaultAudioLang =
    winnerLang === "en"
      ? "en"
      : audioVersions.some((version) => version.lang === "en")
        ? (winnerLang ?? undefined)
        : undefined;

  return {
    ok: true,
    providerId,
    streamUrl: proved.url,
    referer,
    validated: true,
    ...(typeof proved.measured.maxVideoHeight === "number" &&
    proved.measured.maxVideoHeight > 0
      ? { maxVideoHeight: proved.measured.maxVideoHeight }
      : {}),
    ...(proved.measured.audioLanguages?.length
      ? { audioLanguages: proved.measured.audioLanguages }
      : {}),
    ...(audioVersions.length > 0 ? { audioVersions } : {}),
    ...(defaultAudioLang ? { defaultAudioLang } : {}),
    ...(subtitles.length > 0 ? { subtitles } : {}),
    ...(qualities.length > 0 ? { qualities } : {}),
  };
};

export async function scrapeCineruv(
  input: ScrapeMediaInput,
): Promise<ScrapeResult> {
  const providerId = "cineruv" as const;
  let lastError = "Cineruv scrape failed";

  for (const host of CINERUV_HOSTS) {
    if (input.signal?.aborted) break;
    try {
      const result = await scrapeHost(host, input);
      if (result?.ok) return result;
      if (result && !result.ok) lastError = result.error;
    } catch (error) {
      lastError = error instanceof Error ? error.message : lastError;
    }
  }

  return { ok: false, providerId, error: lastError };
}
