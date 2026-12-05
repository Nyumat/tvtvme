#!/usr/bin/env bun --preload ./scripts/preload-server-only.ts
/**
 * Live audit: TMDB scrapers + FMHY-style HTTP APIs → scrape ok + HLS segment probe.
 *
 * Usage (from apps/web):
 *   bun scripts/audit-hls-segments.mts
 *   bun scripts/audit-hls-segments.mts --external-only
 *   bun scripts/audit-hls-segments.mts --providers-only
 */
import { config as loadEnv } from "dotenv";
import { resolve } from "node:path";
import { ProxyAgent, fetch as undiciFetch } from "undici";

import { TMDB_SCRAPE_PROVIDER_REGISTRY } from "../lib/providers/registry.ts";
import { scrapeProvider } from "../lib/scrape/index.ts";
import type {
  ScrapeMediaInput,
  ScrapeProviderId,
} from "../lib/scrape/types.ts";
import { probeScrapePlaybackPath } from "../lib/scrape/playback-probe.ts";
import {
  appendVidnestStreamNonce,
  parseVidnestApiBody,
} from "../lib/scrape/vidnest-stream-nonce.ts";
import { VIDNEST_SCRAPE_RESOLVERS } from "../lib/scrape/providers/vidnest.ts";
import { extractVidnestStreams } from "../lib/scrape/vidnest-shared.ts";
import { looksLikeStreamUrl } from "../lib/scrape/stream-url-patterns.ts";

loadEnv({ path: resolve(process.cwd(), ".env") });
loadEnv({ path: resolve(process.cwd(), ".env.local"), override: true });

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

type Case = {
  label: string;
  input: ScrapeMediaInput;
};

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
    ...init,
    dispatcher,
  }) as unknown as Response;
};

const inferKind = (url: string) => {
  if (looksLikeStreamUrl(url, "mp4")) return "mp4" as const;
  if (looksLikeStreamUrl(url, "dash")) return "dash" as const;
  return "hls" as const;
};

const auditProvider = async (
  providerId: ScrapeProviderId,
  case_: Case,
): Promise<Row> => {
  const t0 = Date.now();
  try {
    const result = await scrapeProvider(providerId, case_.input);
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
      { timeoutMs: 12_000, retryAttempts: 1 },
    );
    const short = result.streamUrl.replace(/^https?:\/\//, "").slice(0, 56);
    return {
      source: providerId,
      case: case_.label,
      scrapeOk: true,
      segmentOk,
      ms,
      detail: segmentOk
        ? `${kind} ${short}…`
        : `scrape ok but segment probe failed (${kind})`,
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
    const response = await fetch(apiUrl, {
      headers: {
        Accept: "application/json",
        Referer: "https://vidnest.fun/",
        "User-Agent": USER_AGENT,
      },
      signal: AbortSignal.timeout(20_000),
    });
    const text = await response.text();
    if (!response.ok) {
      return {
        source,
        case: case_.label,
        scrapeOk: false,
        segmentOk: false,
        ms: Date.now() - t0,
        detail: `HTTP ${response.status}`,
      };
    }
    const parsed = parseVidnestApiBody(text);
    const streams = extractVidnestStreams(parsed);
    const m3u8 = streams.find((s) => /\.m3u8/i.test(s.url))?.url ?? null;
    if (!m3u8) {
      return {
        source,
        case: case_.label,
        scrapeOk: false,
        segmentOk: false,
        ms: Date.now() - t0,
        detail: "no m3u8 in payload",
      };
    }
    const segmentOk = await probeScrapePlaybackPath(
      { url: m3u8, referer: "https://vidnest.fun/" },
      "hls",
      { timeoutMs: 12_000 },
    );
    return {
      source,
      case: case_.label,
      scrapeOk: true,
      segmentOk,
      ms: Date.now() - t0,
      detail: segmentOk
        ? m3u8.slice(0, 64) + "…"
        : "playlist/segment probe failed",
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
        const u = j.sources?.find((s) => s.url?.includes("m3u8"))?.url;
        return u ?? null;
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
      if (body.includes(".m3u8")) {
        const m = body.match(/https?:\/\/[^\s"']+\.m3u8[^\s"']*/i);
        return m?.[0] ?? null;
      }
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
      signal: AbortSignal.timeout(25_000),
    });
    const body = await response.text();
    if (!response.ok) {
      return {
        source: probe.id,
        case: probe.case,
        scrapeOk: false,
        segmentOk: false,
        ms: Date.now() - t0,
        detail: `HTTP ${response.status} ${body.slice(0, 80)}`,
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
        detail: `no stream in JSON (${body.length}b)`,
      };
    }
    const kind = inferKind(stream);
    const segmentOk = await probeScrapePlaybackPath(
      { url: stream, referer: probe.referer },
      kind,
      { timeoutMs: 12_000 },
    );
    return {
      source: probe.id,
      case: probe.case,
      scrapeOk: true,
      segmentOk,
      ms: Date.now() - t0,
      detail: segmentOk ? stream.slice(0, 64) + "…" : "segment probe failed",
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

const printTable = (rows: Row[]) => {
  console.log("| source | case | scrape | segment | ms | detail |");
  console.log("| --- | --- | --- | --- | --- | --- |");
  for (const r of rows) {
    const detail = r.detail.replace(/\|/g, "\\|").slice(0, 120);
    console.log(
      `| ${r.source} | ${r.case} | ${r.scrapeOk ? "✓" : "✗"} | ${r.segmentOk ? "✓" : "✗"} | ${r.ms} | ${detail} |`,
    );
  }
  const pass = rows.filter((r) => r.segmentOk).length;
  console.log(`\nSegment-valid: ${pass}/${rows.length}`);
};

const providersOnly = process.argv.includes("--providers-only");
const externalOnly = process.argv.includes("--external-only");

const main = async () => {
  console.log(
    `SCRAPE_PROXY_URL=${process.env.SCRAPE_PROXY_URL ?? "(unset)"}\n`,
  );
  const rows: Row[] = [];

  if (!externalOnly) {
    const providerIds = TMDB_SCRAPE_PROVIDER_REGISTRY.map(
      (p) => p.id as ScrapeProviderId,
    );
    for (const case_ of CASES) {
      for (const id of providerIds) {
        console.log(`… ${id} ${case_.label}`);
        rows.push(await auditProvider(id, case_));
      }
    }
    if (!providersOnly) {
      for (const case_ of CASES.slice(0, 2)) {
        for (const resolver of VIDNEST_SCRAPE_RESOLVERS) {
          console.log(`… vidnest:${resolver} ${case_.label}`);
          rows.push(await auditVidnestResolver(resolver, case_));
        }
      }
    }
  }

  if (!providersOnly) {
    for (const probe of externalProbes) {
      console.log(`… external ${probe.id}`);
      rows.push(await auditExternal(probe));
    }
  }

  printTable(rows);
};

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
