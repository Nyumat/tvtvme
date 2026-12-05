import { scrapeFetch, scrapeFetchText } from "../fetch";
import { probeScrapePlaybackPath } from "../playback-probe";
import { firstOrderedOkInBatches } from "../race-first";
import type { ScrapeMediaInput, ScrapeResult } from "../types";
import type { VidsrcPlaybackRefresh } from "../vidsrc-constants";

/** Public shell that returns the current player host plus its `vs` query. */
export const VIDSRC_DISCOVERY_ORIGIN = "https://vidsrc.sh";
/** Stream-data API. `data.vidsrcme.ru` no longer completes a TLS handshake. */
const STREAM_API_ORIGIN = "https://data.vidsrc.sh";
/** Player that mints the single-use `api_token` embedded in `window.CONFIG`. */
const PLAYER_ORIGIN = "https://stellarconductornexus.com";
const VIDSRC_WASM_NONCE_BYTES = 12;
/**
 * Single-attempt budgets: the race already enforces per-provider timeouts by
 * aborting the wrapper signal, but these upstream calls never received it —
 * a hanging stream API burned 50s+ in bench (movie:1236045) against a 20s
 * race budget. One attempt each; the race decides what's slow.
 */
const VIDSRC_UPSTREAM_TIMEOUT_MS = 12_000;

export const buildVidsrcStreamApiUrl = (
  input: ScrapeMediaInput,
  apiToken?: string,
): string => {
  const params = new URLSearchParams();
  switch (input.mediaType) {
    case "movie":
      params.set("type", "movie");
      params.set("tmdb", String(input.tmdbId));
      break;
    case "tv":
      params.set("type", "tv");
      params.set("tmdb", String(input.tmdbId));
      params.set("season", String(input.seasonNumber ?? 1));
      params.set("episode", String(input.episodeNumber ?? 1));
      break;
    default: {
      const exhaustive: never = input.mediaType;
      throw new Error(`Unsupported VidSrc media type: ${exhaustive}`);
    }
  }

  const base = `${STREAM_API_ORIGIN}/api.php?${params.toString()}&stream_urls`;
  if (!apiToken) {
    return base;
  }
  return `${base}&api_token=${encodeURIComponent(apiToken)}`;
};

export const buildVidsrcDiscoveryUrl = (input: ScrapeMediaInput): string => {
  const params = new URLSearchParams();
  params.set("type", input.mediaType);
  params.set("id", String(input.tmdbId));
  if (input.mediaType === "tv") {
    params.set("season", String(input.seasonNumber ?? 1));
    params.set("episode", String(input.episodeNumber ?? 1));
  }
  return `${VIDSRC_DISCOVERY_ORIGIN}/vs_src.php?${params.toString()}`;
};

export const buildVidsrcShellReferer = (input: ScrapeMediaInput): string => {
  if (input.mediaType === "movie") {
    return `${VIDSRC_DISCOVERY_ORIGIN}/embed/movie/${input.tmdbId}`;
  }
  const season = input.seasonNumber ?? 1;
  const episode = input.episodeNumber ?? 1;
  return `${VIDSRC_DISCOVERY_ORIGIN}/embed/tv/${input.tmdbId}/${season}/${episode}`;
};

/** Landing `/embed/...` URLs become `/embed/player/...` on the same host. */
export const vidsrcPlayerUrlFromDiscoverySrc = (src: string): string | null => {
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !url.pathname.startsWith("/embed/")) {
    return null;
  }
  if (!url.pathname.startsWith("/embed/player/")) {
    url.pathname = `/embed/player${url.pathname.slice("/embed".length)}`;
  }
  return url.toString();
};

export const extractVidsrcApiToken = (html: string): string | null => {
  const match = html.match(/"apiToken"\s*:\s*"([^"]+)"/);
  const token = match?.[1]?.trim();
  if (!token || token.length < 16 || token.length > 4_000) {
    return null;
  }
  return token;
};

export type VidsrcStreamApiPayload = {
  status_code?: string;
  data?: {
    stream_urls?: string | string[];
  };
  vs?: {
    w?: number;
    wasm_url?: string;
    wasm?: string;
  };
};

export type VidsrcStreamCandidates = {
  plaintext: string[];
  encrypted: string | null;
  wasmUrl: string | null;
  wasmInline: string | null;
};

export const collectVidsrcStreamUrlCandidates = (
  payload: VidsrcStreamApiPayload,
): VidsrcStreamCandidates => {
  const raw = payload.data?.stream_urls;
  if (Array.isArray(raw)) {
    return {
      plaintext: raw.filter(
        (url): url is string =>
          typeof url === "string" && /^https?:\/\//.test(url),
      ),
      encrypted: null,
      wasmUrl: null,
      wasmInline: null,
    };
  }

  if (typeof raw === "string" && (payload.vs?.wasm_url || payload.vs?.wasm)) {
    return {
      plaintext: [],
      encrypted: raw,
      wasmUrl: payload.vs.wasm_url ?? null,
      wasmInline: payload.vs.wasm ?? null,
    };
  }

  if (typeof raw === "string") {
    return {
      plaintext: raw.split("\n").filter((url) => /^https?:\/\//.test(url)),
      encrypted: null,
      wasmUrl: null,
      wasmInline: null,
    };
  }

  return {
    plaintext: [],
    encrypted: null,
    wasmUrl: null,
    wasmInline: null,
  };
};

export const parseVidsrcTokenResponse = (text: string): string => {
  const trimmed = text.trim();
  if (!trimmed || trimmed.startsWith("<")) {
    return "";
  }

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (typeof parsed === "string") {
        return parsed.startsWith("<") ? "" : parsed;
      }
      if (parsed && typeof parsed === "object") {
        const record = parsed as Record<string, unknown>;
        for (const key of ["token", "data", "string", "result"] as const) {
          const value = record[key];
          if (
            typeof value === "string" &&
            value.length > 0 &&
            !value.startsWith("<")
          ) {
            return value;
          }
        }
      }
    } catch {
      return trimmed;
    }
  }

  return trimmed;
};

export const applyVidsrcStreamToken = (url: string, token: string): string => {
  if (!token) {
    return url;
  }
  if (url.includes("__TOKEN__") || url.includes("__TOKENPG__")) {
    return url.replaceAll("__TOKEN__", token).replaceAll("__TOKENPG__", token);
  }
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}token=${token}`;
};

const normalizeEmbedSrc = (raw: string): string | null => {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "about:blank") {
    return null;
  }

  if (trimmed.startsWith("//")) {
    return `https:${trimmed}`;
  }

  if (trimmed.startsWith("http")) {
    return trimmed;
  }

  return null;
};

export const extractIframeSrc = (html: string): string | null => {
  const playerIframeTag = html.match(
    /<iframe\b[^>]*\bid=["']player_iframe["'][^>]*>/i,
  );
  if (playerIframeTag?.[0]) {
    const srcMatch = playerIframeTag[0].match(/\bsrc=["']([^"']+)["']/i);
    if (srcMatch?.[1]) {
      const normalized = normalizeEmbedSrc(srcMatch[1]);
      if (normalized) {
        return normalized;
      }
    }
  }

  const playerPatterns = [
    /src=["']([^"']*(?:cloudorchestranova|\/rcp\/|\/prorcp\/|\/embed\/(?:movie|tv|player))[^"']*)["']/i,
    /src=["']([^"']+)["']/i,
  ];

  for (const pattern of playerPatterns) {
    const match = html.match(pattern);
    if (!match?.[1]) {
      continue;
    }

    const normalized = normalizeEmbedSrc(match[1]);
    if (normalized && !normalized.includes("cdnjs.cloudflare.com")) {
      return normalized;
    }
  }

  return null;
};

type VidsrcWasmExports = {
  memory: WebAssembly.Memory;
  alloc: (length: number) => number;
  decrypt: (ptr: number, length: number) => number;
};

const getVidsrcWasmExports = (
  instance: WebAssembly.Instance,
): VidsrcWasmExports | null => {
  const memory = instance.exports.memory;
  const alloc = instance.exports.alloc;
  const decrypt = instance.exports.decrypt;
  if (
    !(memory instanceof WebAssembly.Memory) ||
    typeof alloc !== "function" ||
    typeof decrypt !== "function"
  ) {
    return null;
  }

  return {
    memory,
    alloc: (length: number) => Number(alloc(length)),
    decrypt: (ptr: number, length: number) => Number(decrypt(ptr, length)),
  };
};

const decodeBase64Bytes = (value: string): Uint8Array => {
  const buffer = Buffer.from(value, "base64");
  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
};

const decryptVidsrcStreamUrls = async (
  encrypted: string,
  wasmUrl: string | null,
  wasmInline: string | null,
  playerOrigin: string,
  signal?: AbortSignal,
): Promise<string[]> => {
  let wasmBytes: Uint8Array | null = null;
  if (wasmUrl) {
    const wasmResponse = await scrapeFetch(wasmUrl, {
      headers: {
        Referer: `${playerOrigin}/`,
        Accept: "*/*",
      },
      signal,
      timeoutMs: VIDSRC_UPSTREAM_TIMEOUT_MS,
      retryAttempts: 1,
    });
    if (wasmResponse.ok) {
      wasmBytes = new Uint8Array(await wasmResponse.arrayBuffer());
    }
  }
  if ((!wasmBytes || wasmBytes.byteLength === 0) && wasmInline) {
    wasmBytes = decodeBase64Bytes(wasmInline);
  }
  if (!wasmBytes || wasmBytes.byteLength === 0) {
    return [];
  }

  const module = await WebAssembly.compile(Uint8Array.from(wasmBytes));
  const instance = new WebAssembly.Instance(module, {});
  const exports = getVidsrcWasmExports(instance);
  if (!exports) {
    return [];
  }

  const encryptedBytes = decodeBase64Bytes(encrypted);
  const ptr = exports.alloc(encryptedBytes.byteLength);
  new Uint8Array(exports.memory.buffer, ptr, encryptedBytes.byteLength).set(
    encryptedBytes,
  );
  const outLen = exports.decrypt(ptr, encryptedBytes.byteLength);
  if (!Number.isFinite(outLen) || outLen <= 0) {
    return [];
  }

  const plaintext = new TextDecoder().decode(
    new Uint8Array(
      exports.memory.buffer,
      ptr + VIDSRC_WASM_NONCE_BYTES,
      outLen,
    ),
  );
  return plaintext.split("\n").filter((url) => /^https?:\/\//.test(url));
};

export const buildVidsrcGenerateUrl = (
  tokenHost: string,
  apiToken?: string,
): string => {
  const base = `https://${tokenHost}/generate.php`;
  return apiToken ? `${base}?api_token=${encodeURIComponent(apiToken)}` : base;
};

const tokenHostFromUrl = (url: string): string | null => {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
};

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const fetchVidsrcJwt = async (
  tokenHost: string,
  playerOrigin: string,
  apiToken: string,
  signal?: AbortSignal,
): Promise<string> => {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) {
      await sleep(1_500);
    }
    const tokenResponse = await scrapeFetchText(
      buildVidsrcGenerateUrl(tokenHost, apiToken),
      { Referer: `${playerOrigin}/` },
      {
        signal,
        timeoutMs: VIDSRC_UPSTREAM_TIMEOUT_MS,
        retryAttempts: 1,
      },
    );
    const token = parseVidsrcTokenResponse(tokenResponse.text);
    if (token) {
      return token;
    }
    if (tokenResponse.status !== 429 && tokenResponse.status !== 503) {
      return "";
    }
  }
  return "";
};

const mintVidsrcStream = async (
  rawStreamUrl: string,
  tokenCache: Map<string, string>,
  playerOrigin: string,
  apiToken: string,
  signal?: AbortSignal,
): Promise<ScrapeResult | null> => {
  const tokenHost = tokenHostFromUrl(rawStreamUrl);
  if (!tokenHost) {
    return null;
  }

  let token = tokenCache.get(tokenHost);
  if (!token) {
    token = await fetchVidsrcJwt(tokenHost, playerOrigin, apiToken, signal);
    if (!token) {
      return null;
    }
    tokenCache.set(tokenHost, token);
  }

  const masterTemplate = applyVidsrcStreamToken(rawStreamUrl, "__TOKEN__");
  const streamUrl = applyVidsrcStreamToken(rawStreamUrl, token);
  const playbackRefresh: VidsrcPlaybackRefresh = {
    providerId: "vidsrc",
    tokenHost,
    masterTemplate,
    playerOrigin,
    playerReferer: `${playerOrigin}/`,
    apiToken,
  };

  return {
    ok: true,
    providerId: "vidsrc",
    streamUrl,
    referer: `${playerOrigin}/`,
    playbackRefresh,
  };
};

const resolveVidsrcApiToken = async (
  input: ScrapeMediaInput,
): Promise<{ apiToken: string; playerOrigin: string } | { error: string }> => {
  const discovery = await scrapeFetchText(
    buildVidsrcDiscoveryUrl(input),
    {
      Accept: "application/json",
      Referer: buildVidsrcShellReferer(input),
    },
    {
      signal: input.signal,
      timeoutMs: VIDSRC_UPSTREAM_TIMEOUT_MS,
      retryAttempts: 1,
    },
  );
  if (discovery.status !== 200) {
    return { error: `VidSrc discovery failed (${discovery.status})` };
  }

  let shellSrc = "";
  try {
    const parsed = JSON.parse(discovery.text) as { src?: unknown };
    if (typeof parsed.src === "string") {
      shellSrc = parsed.src;
    }
  } catch {
    return { error: "VidSrc discovery returned invalid JSON" };
  }

  const playerUrl = vidsrcPlayerUrlFromDiscoverySrc(shellSrc);
  if (!playerUrl) {
    return { error: "VidSrc player URL missing" };
  }

  let playerOrigin = PLAYER_ORIGIN;
  try {
    playerOrigin = new URL(playerUrl).origin;
  } catch {
    playerOrigin = PLAYER_ORIGIN;
  }

  const player = await scrapeFetchText(
    playerUrl,
    {
      Accept: "text/html",
      // The shell iframe is vidsrc.sh. The player host 403s a document
      // request whose Referer is its own origin.
      Referer: buildVidsrcShellReferer(input),
    },
    {
      signal: input.signal,
      timeoutMs: VIDSRC_UPSTREAM_TIMEOUT_MS,
      retryAttempts: 1,
    },
  );
  if (player.status !== 200) {
    return { error: `VidSrc player page failed (${player.status})` };
  }

  const apiToken = extractVidsrcApiToken(player.text);
  if (!apiToken) {
    return {
      error: /"(?:turnstile|cstCaptcha)"\s*:\s*true\b/.test(player.text)
        ? "VidSrc requires browser verification"
        : "VidSrc player token missing",
    };
  }

  return { apiToken, playerOrigin };
};

const scrapeVidSrcFromApi = async (
  input: ScrapeMediaInput,
): Promise<ScrapeResult> => {
  const providerId = "vidsrc";
  const mintedToken = await resolveVidsrcApiToken(input);
  if ("error" in mintedToken) {
    return { ok: false, providerId, error: mintedToken.error };
  }
  const { apiToken, playerOrigin } = mintedToken;
  const api = await scrapeFetchText(
    buildVidsrcStreamApiUrl(input, apiToken),
    {
      Accept: "application/json",
      Referer: `${playerOrigin}/`,
    },
    {
      signal: input.signal,
      timeoutMs: VIDSRC_UPSTREAM_TIMEOUT_MS,
      retryAttempts: 1,
    },
  );

  if (api.status !== 200) {
    return {
      ok: false,
      providerId,
      error: `VidSrc stream API failed (${api.status})`,
    };
  }

  let payload: VidsrcStreamApiPayload;
  try {
    payload = JSON.parse(api.text) as VidsrcStreamApiPayload;
  } catch {
    return {
      ok: false,
      providerId,
      error: "VidSrc stream API returned invalid JSON",
    };
  }

  const candidates = collectVidsrcStreamUrlCandidates(payload);
  let streamUrls = candidates.plaintext;
  if (streamUrls.length === 0 && candidates.encrypted) {
    streamUrls = await decryptVidsrcStreamUrls(
      candidates.encrypted,
      candidates.wasmUrl,
      candidates.wasmInline,
      playerOrigin,
      input.signal,
    );
  }

  if (streamUrls.length === 0) {
    return { ok: false, providerId, error: "VidSrc stream URLs missing" };
  }

  let mintedAny = false;
  const tokenCache = new Map<string, string>();
  const winner = await firstOrderedOkInBatches(
    streamUrls,
    async (rawStreamUrl, candidateSignal) => {
      const minted = await mintVidsrcStream(
        rawStreamUrl,
        tokenCache,
        playerOrigin,
        apiToken,
        candidateSignal,
      );
      if (!minted?.ok) {
        return null;
      }
      mintedAny = true;
      const playable = await probeScrapePlaybackPath(
        {
          url: minted.streamUrl,
          referer: minted.referer ?? `${playerOrigin}/`,
        },
        "hls",
        { signal: candidateSignal },
      );
      return playable ? minted : null;
    },
    2,
    { signal: input.signal },
  );
  if (winner) {
    return { ...winner.value, validated: true };
  }

  return {
    ok: false,
    providerId,
    error: mintedAny
      ? "VidSrc stream URLs failed validation"
      : "VidSrc JWT token missing",
  };
};

export async function scrapeVidSrc(
  input: ScrapeMediaInput,
): Promise<ScrapeResult> {
  try {
    return await scrapeVidSrcFromApi(input);
  } catch (error) {
    return {
      ok: false,
      providerId: "vidsrc",
      error:
        error instanceof Error
          ? error.message
          : "VidSrc scrape failed unexpectedly",
    };
  }
}

/** Same API path as scrapeVidSrc — 2Embed uses this as a stream fallback. */
export async function scrapeVidSrcMirrorEmbed(
  input: ScrapeMediaInput,
): Promise<ScrapeResult> {
  return scrapeVidSrc(input);
}
