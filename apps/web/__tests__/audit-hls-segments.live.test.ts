import { describe, expect, it } from "vitest";
import { ProxyAgent, fetch as undiciFetch } from "undici";

import { TMDB_SCRAPE_PROVIDER_REGISTRY } from "@/lib/providers/registry";
import { scrapeFetchText } from "@/lib/scrape/fetch";
import { scrapeProvider } from "@/lib/scrape/index";
import { probeScrapePlaybackPath } from "@/lib/scrape/playback-probe";
import { VIDNEST_SCRAPE_RESOLVERS } from "@/lib/scrape/providers/vidnest";
import { looksLikeStreamUrl } from "@/lib/scrape/stream-url-patterns";
import type { ScrapeMediaInput, ScrapeProviderId } from "@/lib/scrape/types";
import {
  appendVidnestStreamNonce,
  parseVidnestApiBody,
} from "@/lib/scrape/vidnest-stream-nonce";
import { extractVidnestStreams } from "@/lib/scrape/vidnest-shared";

const enabled = process.env.AUDIT_HLS_SEGMENTS === "1";
const providersOnly = process.env.AUDIT_PROVIDERS_ONLY === "1";
const externalOnly = process.env.AUDIT_EXTERNAL_ONLY === "1";
const vidnestOnly = process.env.AUDIT_VIDNEST_ONLY === "1";

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

type Case = { label: string; input: ScrapeMediaInput };

const CASES: Case[] = [
  { label: "movie/550", input: { mediaType: "movie", tmdbId: 550 } },
  {
    label: "tv/1396/1/1",
    input: { mediaType: "tv", tmdbId: 1396, seasonNumber: 1, episodeNumber: 1 },
  },
  {
    label: "anime/95479/1/1",
    input: {
      mediaType: "tv",
      tmdbId: 95479,
      seasonNumber: 1,
      episodeNumber: 1,
    },
  },
];

type Row = {
  source: string;
  case: string;
  scrapeOk: boolean;
  segmentOk: boolean;
  ms: number;
  detail: string;
};

const inferKind = (url: string) => {
  if (looksLikeStreamUrl(url, "mp4")) return "mp4" as const;
  if (looksLikeStreamUrl(url, "dash")) return "dash" as const;
  return "hls" as const;
};

const scrapeProxyDispatcher = (): ProxyAgent | undefined => {
  const proxy = process.env.SCRAPE_PROXY_URL?.trim();
  return proxy ? new ProxyAgent(proxy) : undefined;
};

const proxiedFetch = async (
  url: string,
  init: RequestInit & { headers?: Record<string, string> },
): Promise<Response> => {
  const dispatcher = scrapeProxyDispatcher();
  if (!dispatcher) {
    return fetch(url, init);
  }
  return undiciFetch(url, {
    method: init.method ?? "GET",
    headers: init.headers as Record<string, string>,
    body: init.body as import("undici").BodyInit | undefined,
    signal: init.signal,
    redirect: init.redirect,
    dispatcher,
  }) as unknown as Response;
};

const withTimeout = async <T>(
  promise: Promise<T>,
  ms: number,
  label: string,
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${label} timed out after ${ms}ms`)),
          ms,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};

const auditProvider = async (
  providerId: ScrapeProviderId,
  case_: Case,
): Promise<Row> => {
  const t0 = Date.now();
  const timeoutMs =
    providerId === "direct"
      ? 45_000
      : providerId === "moviesapi"
        ? 120_000
        : 90_000;
  try {
    const result = await withTimeout(
      scrapeProvider(providerId, case_.input),
      timeoutMs,
      providerId,
    );
    const ms = Date.now() - t0;
    if (!result.ok) {
      return {
        source: providerId,
        case: case_.label,
        scrapeOk: false,
        segmentOk: false,
        ms,
        detail: result.error ?? "scrape failed",
      };
    }
    const kind = inferKind(result.streamUrl);
    const segmentOk = await probeScrapePlaybackPath(
      { url: result.streamUrl, referer: result.referer },
      kind,
      { timeoutMs: 15_000, retryAttempts: 1 },
    );
    return {
      source: providerId,
      case: case_.label,
      scrapeOk: true,
      segmentOk,
      ms,
      detail: segmentOk
        ? `${kind} ${result.streamUrl.slice(0, 72)}…`
        : `segment probe failed (${kind})`,
    };
  } catch (error) {
    return {
      source: providerId,
      case: case_.label,
      scrapeOk: false,
      segmentOk: false,
      ms: Date.now() - t0,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
};

const buildVidnestPath = (
  resolver: string,
  input: ScrapeMediaInput,
): string => {
  if (input.mediaType === "movie") {
    return `/${resolver}/movie/${input.tmdbId}`;
  }
  const s = input.seasonNumber ?? 1;
  const e = input.episodeNumber ?? 1;
  return `/${resolver}/tv/${input.tmdbId}/${s}/${e}`;
};

const auditVidnestResolver = async (
  resolver: string,
  case_: Case,
): Promise<Row> => {
  const t0 = Date.now();
  const source = `vidnest:${resolver}`;
  try {
    const path = buildVidnestPath(resolver, case_.input);
    const apiUrl = appendVidnestStreamNonce(
      `https://promox.vidnest.fun${path}`,
    );
    const { text } = await scrapeFetchText(
      apiUrl,
      {
        Accept: "application/json",
        Referer: "https://vidnest.fun/",
        "User-Agent": USER_AGENT,
      },
      { timeoutMs: 25_000 },
    );
    const parsed = await parseVidnestApiBody(text);
    if (!parsed) {
      return {
        source,
        case: case_.label,
        scrapeOk: false,
        segmentOk: false,
        ms: Date.now() - t0,
        detail: "invalid vidnest payload",
      };
    }
    const streams = extractVidnestStreams(parsed);
    const pick =
      streams.find((s) => /\.m3u8/i.test(s.url)) ??
      streams.find((s) => /\.mp4/i.test(s.url)) ??
      streams[0];
    const streamUrl = pick?.url ?? null;
    if (!streamUrl) {
      return {
        source,
        case: case_.label,
        scrapeOk: false,
        segmentOk: false,
        ms: Date.now() - t0,
        detail: "no streams in payload",
      };
    }
    const kind = inferKind(streamUrl);
    const segmentOk = await probeScrapePlaybackPath(
      { url: streamUrl, referer: "https://vidnest.fun/" },
      kind,
      { timeoutMs: 15_000 },
    );
    return {
      source,
      case: case_.label,
      scrapeOk: true,
      segmentOk,
      ms: Date.now() - t0,
      detail: segmentOk
        ? `${kind} ${streamUrl.slice(0, 72)}…`
        : "segment probe failed",
    };
  } catch (error) {
    return {
      source,
      case: case_.label,
      scrapeOk: false,
      segmentOk: false,
      ms: Date.now() - t0,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
};

type ExternalProbe = {
  id: string;
  case: string;
  url: string;
  referer?: string;
  parseStream: (body: string) => string | null;
};

const externalProbes: ExternalProbe[] = [
  {
    id: "rgshows.me movie",
    case: "movie/550",
    url: "https://api.rgshows.me/main/movie/550",
    referer: "https://rgshows.me/",
    parseStream: (body) => {
      try {
        const j = JSON.parse(body) as { sources?: { file?: string }[] };
        return j.sources?.[0]?.file?.trim() ?? null;
      } catch {
        return null;
      }
    },
  },
  {
    id: "rgshows.me tv",
    case: "tv/1396/1/1",
    url: "https://api.rgshows.me/main/tv/1396/1/1",
    referer: "https://rgshows.me/",
    parseStream: (body) => {
      try {
        const j = JSON.parse(body) as { sources?: { file?: string }[] };
        return j.sources?.[0]?.file?.trim() ?? null;
      } catch {
        return null;
      }
    },
  },
  {
    id: "rgshows.ru movie",
    case: "movie/550",
    url: "https://api.rgshows.ru/main/movie/550",
    referer: "https://rgshows.ru/",
    parseStream: (body) => {
      try {
        const j = JSON.parse(body) as { sources?: { file?: string }[] };
        return j.sources?.[0]?.file?.trim() ?? null;
      } catch {
        return null;
      }
    },
  },
  {
    id: "frembed movie",
    case: "movie/550",
    url: "https://frembed.surf/api/public/v1/movies/550",
    parseStream: (body) => {
      try {
        const j = JSON.parse(body) as { data?: { stream?: string } };
        const s = j.data?.stream;
        return typeof s === "string" && s.startsWith("http") ? s : null;
      } catch {
        return null;
      }
    },
  },
  {
    id: "videasy movie",
    case: "movie/550",
    url: "https://api.videasy.net/myflixerzupcloud/sources-with-title?tmdbId=550&mediaType=movie&title=Fight%20Club",
    parseStream: (body) => {
      try {
        const j = JSON.parse(body) as { sources?: { url?: string }[] };
        return j.sources?.find((s) => s.url?.includes("m3u8"))?.url ?? null;
      } catch {
        return null;
      }
    },
  },
  {
    id: "streamprovider",
    case: "movie/550",
    url: "https://streamprovider.byteful.me/api/stream?type=movie&id=550",
    parseStream: (body) => {
      const m = body.match(/https?:\/\/[^\s"']+\.m3u8[^\s"']*/i);
      if (m?.[0]) return m[0];
      try {
        const j = JSON.parse(body) as { url?: string; stream?: string };
        return j.url ?? j.stream ?? null;
      } catch {
        return null;
      }
    },
  },
];

const auditExternal = async (probe: ExternalProbe): Promise<Row> => {
  const t0 = Date.now();
  try {
    const response = await proxiedFetch(probe.url, {
      headers: {
        Accept: "application/json, */*",
        Referer: probe.referer ?? probe.url,
        "User-Agent": USER_AGENT,
      },
      signal: AbortSignal.timeout(30_000),
    });
    const body = await response.text();
    if (!response.ok) {
      return {
        source: probe.id,
        case: probe.case,
        scrapeOk: false,
        segmentOk: false,
        ms: Date.now() - t0,
        detail: `HTTP ${response.status}`,
      };
    }
    const stream = probe.parseStream(body);
    if (!stream) {
      return {
        source: probe.id,
        case: probe.case,
        scrapeOk: false,
        segmentOk: false,
        ms: Date.now() - t0,
        detail: `no stream (${body.length}b)`,
      };
    }
    const kind = inferKind(stream);
    const segmentOk = await probeScrapePlaybackPath(
      { url: stream, referer: probe.referer },
      kind,
      { timeoutMs: 15_000 },
    );
    return {
      source: probe.id,
      case: probe.case,
      scrapeOk: true,
      segmentOk,
      ms: Date.now() - t0,
      detail: segmentOk ? stream.slice(0, 72) + "…" : "segment probe failed",
    };
  } catch (error) {
    return {
      source: probe.id,
      case: probe.case,
      scrapeOk: false,
      segmentOk: false,
      ms: Date.now() - t0,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
};

const printRows = (rows: Row[]) => {
  for (const r of rows) {
    const mark = r.segmentOk ? "PASS" : "FAIL";
    console.log(
      `[${mark}] ${r.source} | ${r.case} | scrape=${r.scrapeOk} | ${r.ms}ms | ${r.detail}`,
    );
  }
  const pass = rows.filter((r) => r.segmentOk).length;
  console.log(`\nSegment-valid: ${pass}/${rows.length}`);
};

describe.runIf(enabled)("audit HLS segments (live)", () => {
  it("curl-audit providers and FMHY candidates", async () => {
    const rows: Row[] = [];

    if (!externalOnly && !vidnestOnly) {
      const providerIds = TMDB_SCRAPE_PROVIDER_REGISTRY.map(
        (p) => p.id as ScrapeProviderId,
      );
      for (const case_ of CASES) {
        const caseRows = await Promise.all(
          providerIds.map((id) => auditProvider(id, case_)),
        );
        rows.push(...caseRows);
      }
    }

    if (vidnestOnly || (!providersOnly && !externalOnly)) {
      for (const case_ of CASES.slice(0, 2)) {
        for (const resolver of VIDNEST_SCRAPE_RESOLVERS) {
          rows.push(await auditVidnestResolver(resolver, case_));
        }
      }
    }

    if (!providersOnly && !vidnestOnly) {
      for (const probe of externalProbes) {
        rows.push(await auditExternal(probe));
      }
    }

    printRows(rows);
    expect(rows.length).toBeGreaterThan(0);
  }, 1_800_000);
});
