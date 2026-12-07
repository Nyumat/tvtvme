#!/usr/bin/env bun
/**
 * Live smoke for enabled in-house scrape (VidLink).
 * Hexa is in the TMDB scrape race.
 *
 * Usage: cd apps/web && bun scripts/verify-enc-dec-providers.mts [--e2e]
 */
import { config as loadEnv } from "dotenv";
import { resolve } from "node:path";

import { encryptVidlinkMediaId } from "../lib/scrape/vidlink-cipher.ts";
import {
  encHexaCapToken,
  resetHexaWasmSessionForTests,
} from "../lib/scrape/hexa-wasm-session.ts";
import { ProxyAgent, fetch as undiciFetch } from "undici";

loadEnv({ path: resolve(process.cwd(), ".env") });
loadEnv({ path: resolve(process.cwd(), ".env.local"), override: true });

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

type SmokeRow = { id: string; ok: boolean; ms: number; detail: string };

const movieInput = { mediaType: "movie" as const, tmdbId: 550 };

const runSmoke = async (
  id: string,
  fn: () => Promise<string>,
): Promise<SmokeRow> => {
  const t0 = Date.now();
  try {
    const detail = await fn();
    return { id, ok: true, ms: Date.now() - t0, detail };
  } catch (error) {
    return {
      id,
      ok: false,
      ms: Date.now() - t0,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
};

const scrapeProxyDispatcher = (): ProxyAgent | undefined => {
  const proxy = process.env.SCRAPE_PROXY_URL?.trim();
  if (!proxy) {
    return undefined;
  }
  return new ProxyAgent(proxy);
};

const proxiedFetch = async (
  url: string,
  init: RequestInit & { method?: string; headers?: Record<string, string> },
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

const findPlayableUrl = (value: unknown): string | null => {
  const walk = (node: unknown): string | null => {
    if (typeof node === "string") {
      const trimmed = node.trim();
      if (
        /^https?:\/\//i.test(trimmed) &&
        (/\.m3u8(?:[?#]|$)/i.test(trimmed) ||
          /\.mp4(?:[?#]|$)/i.test(trimmed) ||
          /\/media\//i.test(trimmed) ||
          /\/pl\//i.test(trimmed))
      ) {
        return trimmed;
      }
      return null;
    }
    if (Array.isArray(node)) {
      for (const entry of node) {
        const hit = walk(entry);
        if (hit) {
          return hit;
        }
      }
      return null;
    }
    if (node && typeof node === "object") {
      for (const key of ["url", "file", "link", "src"] as const) {
        const hit = walk((node as Record<string, unknown>)[key]);
        if (hit) {
          return hit;
        }
      }
      for (const entry of Object.values(node as Record<string, unknown>)) {
        const hit = walk(entry);
        if (hit) {
          return hit;
        }
      }
    }
    return null;
  };
  return walk(value);
};

const smokeVidlinkCipher = async (): Promise<string> => {
  const token = encryptVidlinkMediaId(movieInput.tmdbId);
  if (token.length < 40 || !/^[A-Za-z0-9_-]+$/.test(token)) {
    throw new Error("VidLink token shape invalid");
  }
  return `len=${token.length} prefix=${token.slice(0, 8)}…`;
};

const smokeVidlinkApi = async (): Promise<string> => {
  const token = encryptVidlinkMediaId(movieInput.tmdbId);
  const url = `https://vidlink.pro/api/b/movie/${token}?multiLang=1`;
  const response = await proxiedFetch(url, {
    headers: {
      Accept: "application/json",
      Origin: "https://vidlink.pro",
      Referer: "https://vidlink.pro/",
      "User-Agent": USER_AGENT,
    },
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) {
    throw new Error(`VidLink API HTTP ${response.status}`);
  }
  const text = await response.text();
  return `HTTP ${response.status} bytes=${text.length}`;
};

const smokeHexaEnc = async (): Promise<string> => {
  const token = await encHexaCapToken();
  return `token=${token.slice(0, 12)}…`;
};

const e2eVidlinkMovie = async (): Promise<string> => {
  const token = encryptVidlinkMediaId(movieInput.tmdbId);
  const apiUrl = `https://vidlink.pro/api/b/movie/${token}?multiLang=1`;
  const api = await proxiedFetch(apiUrl, {
    headers: {
      Accept: "application/json",
      Origin: "https://vidlink.pro",
      Referer: "https://vidlink.pro/",
      "User-Agent": USER_AGENT,
    },
    signal: AbortSignal.timeout(25_000),
  });
  if (!api.ok) {
    throw new Error(`vidlink API HTTP ${api.status}`);
  }
  const payload: unknown = await api.json();
  const streamUrl = findPlayableUrl(payload);
  if (!streamUrl) {
    throw new Error("vidlink API missing playable URL");
  }
  return `stream=${streamUrl.slice(0, 72)}…`;
};

const e2eHexaMovie550 = async (): Promise<string> => {
  const { scrapeProvider } = await import("../lib/scrape/index.ts");
  const result = await scrapeProvider("hexa", {
    mediaType: "movie",
    tmdbId: 550,
  });
  if (!result.ok) {
    throw new Error(result.error ?? "hexa scrape failed");
  }
  return `stream=${result.streamUrl.slice(0, 72)}…`;
};

const main = async () => {
  console.log("in-house scrape smoke (VidLink enabled)");
  console.log(
    `SCRAPE_PROXY_URL=${process.env.SCRAPE_PROXY_URL ?? "(unset)"}\n`,
  );

  const rows: SmokeRow[] = [];
  rows.push(await runSmoke("vidlink-cipher", smokeVidlinkCipher));
  rows.push(await runSmoke("vidlink-api", smokeVidlinkApi));
  rows.push(await runSmoke("hexa-cap", smokeHexaEnc));

  for (const row of rows) {
    console.log(
      `${row.ok ? "OK" : "FAIL"} ${row.id.padEnd(26)} ${String(row.ms).padStart(6)}ms  ${row.detail}`,
    );
  }

  const ok = rows.filter((r) => r.ok).length;
  console.log(`\nSummary: ${ok}/${rows.length}`);

  if (process.argv.includes("--e2e")) {
    console.log("\n=== E2E scrape probes ===\n");
    const e2eRows: SmokeRow[] = [];
    e2eRows.push(await runSmoke("e2e-vidlink", e2eVidlinkMovie));
    e2eRows.push(await runSmoke("e2e-hexa", e2eHexaMovie550));
    for (const row of e2eRows) {
      console.log(
        `${row.ok ? "OK" : "FAIL"} ${row.id.padEnd(26)} ${String(row.ms).padStart(6)}ms  ${row.detail}`,
      );
    }
    const e2eOk = e2eRows.filter((r) => r.ok).length;
    console.log(`\nE2E summary: ${e2eOk}/${e2eRows.length}`);
    if (e2eOk < e2eRows.length) {
      process.exitCode = 1;
    }
  }

  if (ok < rows.length) {
    process.exitCode = 1;
  }

  await resetHexaWasmSessionForTests().catch(() => undefined);
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
