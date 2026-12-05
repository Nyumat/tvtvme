import "server-only";

import { createHash } from "node:crypto";

import { scrapeFetch } from "../../fetch";
import type { AnimeScrapeInput, AnimeScrapeResult } from "../types";

const ORIGIN = "https://anikino.net";
const providerId = "anikino" as const;
const SESSION_SKEW_MS = 60_000;
const REQUEST_TIMEOUT_MS = 12_000;

type AnikinoSession = {
  sid: string;
  pow: string;
  expiresAt: number;
};

type AnikinoJar = Map<string, { value: string; maxAgeMs: number }>;

let session: AnikinoSession | null = null;
let sessionPromise: Promise<AnikinoSession> | null = null;

export const buildAnikinoEmbedPath = (
  anilistId: number,
  episodeNumber: number,
  translationType: AnimeScrapeInput["translationType"],
): string => {
  const audio = translationType === "dub" ? "dub" : "sub";
  return `/embed/anime/anilist-${anilistId}/${episodeNumber}?audio=${audio}`;
};

export const extractAnikinoActivationTicket = (html: string): string | null =>
  html.match(/var activation = "([^"]+)"/)?.[1] ?? null;

const readSetCookies = (response: Response): string[] => {
  if (typeof response.headers.getSetCookie === "function") {
    return response.headers.getSetCookie();
  }
  const single = response.headers.get("set-cookie");
  return single ? [single] : [];
};

const storeCookies = (jar: AnikinoJar, response: Response): void => {
  for (const cookie of readSetCookies(response)) {
    const [pair] = cookie.split(";");
    const splitAt = pair?.indexOf("=") ?? -1;
    if (!pair || splitAt <= 0) continue;
    const name = pair.slice(0, splitAt).trim();
    const value = pair.slice(splitAt + 1).trim();
    const maxAge = cookie.match(/Max-Age=(\d+)/i)?.[1];
    jar.set(name, {
      value,
      maxAgeMs: maxAge ? Number(maxAge) * 1000 : 60 * 60_000,
    });
  }
};

const cookieHeader = (jar: AnikinoJar): string =>
  [...jar.entries()]
    .map(([name, cookie]) => `${name}=${cookie.value}`)
    .join("; ");

const anikinoFetch = async (
  path: string,
  jar: AnikinoJar,
  signal: AbortSignal | undefined,
  init?: { method?: "POST"; body?: string },
): Promise<Response> => {
  const headers: Record<string, string> = {
    Accept: init?.body ? "application/json" : "text/html,application/json",
    Referer: `${ORIGIN}/`,
  };
  const cookie = cookieHeader(jar);
  if (cookie) headers.Cookie = cookie;
  if (init?.body) headers["Content-Type"] = "application/json";
  const response = await scrapeFetch(`${ORIGIN}${path}`, {
    method: init?.method,
    body: init?.body,
    headers,
    timeoutMs: REQUEST_TIMEOUT_MS,
    retryAttempts: 1,
    curlFallback: !init?.body,
    signal,
  });
  storeCookies(jar, response);
  return response;
};

const solveAnikinoProof = (seed: string, difficulty: number): string | null => {
  if (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 8) {
    return null;
  }
  const prefix = "0".repeat(difficulty);
  for (let index = 0; index < 80_000_000; index += 1) {
    const digest = createHash("sha256")
      .update(`${seed}:${index}`)
      .digest("hex");
    if (digest.startsWith(prefix)) return String(index);
  }
  return null;
};

const openAnikinoSession = async (
  signal: AbortSignal | undefined,
): Promise<AnikinoSession> => {
  const jar: AnikinoJar = new Map();
  const challengeResponse = await anikinoFetch(
    "/api/pow-challenge",
    jar,
    signal,
  );
  if (!challengeResponse.ok) {
    throw new Error(`AniKino challenge failed (${challengeResponse.status})`);
  }
  const challenge = (await challengeResponse.json()) as {
    seed?: unknown;
    difficulty?: unknown;
    token?: unknown;
  };
  if (
    typeof challenge.seed !== "string" ||
    typeof challenge.token !== "string" ||
    typeof challenge.difficulty !== "number"
  ) {
    throw new Error("AniKino challenge was incomplete");
  }
  const solution = solveAnikinoProof(challenge.seed, challenge.difficulty);
  if (!solution) throw new Error("AniKino challenge was not solved");
  const verify = await anikinoFetch("/api/pow-verify", jar, signal, {
    method: "POST",
    body: JSON.stringify({
      seed: challenge.seed,
      token: challenge.token,
      solution,
      automationSignals: {
        webdriver: false,
        pluginsEmpty: false,
        languagesEmpty: false,
        cdpConsoleSignal: false,
      },
    }),
  });
  if (!verify.ok) throw new Error(`AniKino verify failed (${verify.status})`);
  await verify.text();
  const sid = jar.get("aniko_sid");
  const pow = jar.get("aniko_pow");
  if (!sid || !pow) throw new Error("AniKino session cookie missing");
  return {
    sid: sid.value,
    pow: pow.value,
    expiresAt: Date.now() + Math.min(sid.maxAgeMs, pow.maxAgeMs),
  };
};

const ensureAnikinoSession = async (
  signal: AbortSignal | undefined,
): Promise<AnikinoSession> => {
  if (session && session.expiresAt - SESSION_SKEW_MS > Date.now())
    return session;
  if (sessionPromise) return sessionPromise;
  sessionPromise = openAnikinoSession(signal)
    .then((opened) => {
      session = opened;
      return opened;
    })
    .finally(() => {
      sessionPromise = null;
    });
  return sessionPromise;
};

const jarFromSession = (current: AnikinoSession): AnikinoJar =>
  new Map([
    ["aniko_sid", { value: current.sid, maxAgeMs: 0 }],
    ["aniko_pow", { value: current.pow, maxAgeMs: 0 }],
  ]);

const activateAnikino = async (
  input: AnimeScrapeInput,
  current: AnikinoSession,
): Promise<string> => {
  const jar = jarFromSession(current);
  const embed = await anikinoFetch(
    buildAnikinoEmbedPath(
      input.anilistId,
      input.episodeNumber,
      input.translationType,
    ),
    jar,
    input.signal,
  );
  if (!embed.ok) throw new Error(`AniKino embed failed (${embed.status})`);
  const html = await embed.text();
  const ticket = extractAnikinoActivationTicket(html);
  if (!ticket) throw new Error("AniKino activation ticket missing");
  const activated = await anikinoFetch(
    "/api/embed-activate",
    jar,
    input.signal,
    {
      method: "POST",
      body: JSON.stringify({ ticket }),
    },
  );
  if (!activated.ok) {
    throw new Error(`AniKino activation failed (${activated.status})`);
  }
  const payload = (await activated.json()) as { source?: unknown };
  if (typeof payload.source !== "string" || payload.source.length === 0) {
    const keys =
      payload && typeof payload === "object" ? Object.keys(payload) : [];
    throw new Error(
      `AniKino activation returned no source (${typeof payload.source}: ${keys.join(",")})`,
    );
  }
  const streamUrl = new URL(payload.source, ORIGIN);
  if (streamUrl.protocol !== "https:") {
    throw new Error("AniKino activation returned no source");
  }
  return streamUrl.toString();
};

export async function scrapeAnikino(
  input: AnimeScrapeInput,
): Promise<AnimeScrapeResult> {
  if (!Number.isInteger(input.anilistId) || input.anilistId <= 0) {
    return { ok: false, providerId, error: "AniKino needs an AniList id" };
  }
  if (!Number.isInteger(input.episodeNumber) || input.episodeNumber < 1) {
    return { ok: false, providerId, error: "AniKino needs an episode number" };
  }

  try {
    let current = await ensureAnikinoSession(input.signal);
    let streamUrl: string;
    try {
      streamUrl = await activateAnikino(input, current);
    } catch {
      session = null;
      current = await ensureAnikinoSession(input.signal);
      streamUrl = await activateAnikino(input, current);
    }
    const audio = input.translationType === "dub" ? "en" : "ja";
    return {
      ok: true,
      providerId,
      streamUrl,
      streamKind: "hls",
      referer: `${ORIGIN}/`,
      cookies: `aniko_sid=${current.sid}`,
      defaultAudioLang: audio,
      preferredAudioLang: audio,
    };
  } catch (error) {
    session = null;
    return {
      ok: false,
      providerId,
      error: error instanceof Error ? error.message : "AniKino scrape failed",
    };
  }
}
