import { Buffer } from "node:buffer";
import { readBoundedText } from "@/lib/http/read-bounded-body";
import { PRODUCT_USER_AGENT } from "@/lib/scrape/upstream-headers";
import { scrapeFetch } from "../../fetch";
import {
  flareSolverrAcquireSession,
  flareSolverrGetResult,
  flareSolverrInvalidateSession,
} from "../../flaresolverr";
import { resolveAnimeSearchContext } from "../anilist-meta";
import { buildSubDubAudioVersions } from "../audio-versions";
import { decodeHtmlEntities } from "../html-utils";
import { isExactAnimeTitleMatch } from "../title-match";
import type { AnimeScrapeInput, AnimeScrapeResult } from "../types";

const WCO_ORIGIN = "https://www.wco.tv";
const EMBED_ORIGIN = "https://embed.wcostream.com";
const PAGE_LIMIT = 2 * 1024 * 1024;

/** Only follow provider-owned HTTPS endpoints, never arbitrary scraped URLs. */
export const isWcoUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      (!url.port || url.port === "443") &&
      (url.hostname === "www.wco.tv" ||
        url.hostname === "wcostream.com" ||
        url.hostname.endsWith(".wcostream.com"))
    );
  } catch {
    return false;
  }
};

/** Decode the character array; do not execute upstream JavaScript. */
export const decodeWcoEmbedHtml = (html: string): string => {
  const array = html.match(
    /var\s+\w+\s*=\s*(\[\s*"[A-Za-z0-9+/=]+"[\s\S]*?\]);\s*\w+\.forEach/,
  );
  const offset = html.match(
    /parseInt\(atob\(\w+\)\.replace\([^;]*?\)\s*-\s*(\d+)/,
  )?.[1];
  if (!array?.[1] || !offset || array[1].length > 200_000) return html;
  try {
    const values: unknown = JSON.parse(array[1]);
    if (!Array.isArray(values) || values.length > 10_000) return html;
    const chars = values.map((value: unknown) => {
      if (typeof value !== "string" || !/^[A-Za-z0-9+/=]{1,128}$/.test(value))
        throw new Error("Invalid WCO encoding");
      const code =
        Number(Buffer.from(value, "base64").toString().replace(/\D/g, "")) -
        Number(offset);
      if (!Number.isInteger(code) || code < 0 || code > 65535)
        throw new Error("Invalid WCO character");
      return String.fromCharCode(code);
    });
    return `${html}\n${chars.join("")}`;
  } catch {
    return html;
  }
};

/**
 * Season number for an AniList entry, derived from its season-specific titles
 * ("Jujutsu Kaisen 2nd Season" → 2). Combined WCO franchise pages reuse the
 * same episode numbers across seasons, so this disambiguates the episode list.
 */
export const wcoSeasonFromTitles = (
  titles: readonly string[],
): number | null => {
  for (const title of titles) {
    const match =
      title.match(/\b(?:season|part|cour)\s+(\d{1,2})\b/i) ??
      title.match(/\b(\d{1,2})(?:st|nd|rd|th)\s+season\b/i);
    const season = match?.[1] ? Number.parseInt(match[1], 10) : Number.NaN;
    if (Number.isInteger(season) && season > 0) return season;
  }
  return null;
};

export const extractWcoEpisodeLinks = (
  html: string,
  episode: number,
  targetSeason: number | null = null,
  requireTaggedSeason = false,
) => {
  const entries: Array<{
    lang: "sub" | "dub";
    season: number | null;
    url: string;
  }> = [];
  for (const match of html.matchAll(/<a\b([^>]*)>/gi)) {
    const attrs = match[1] ?? "";
    if (!/class=["'][^"']*\bdark-episode-item\b/.test(attrs)) continue;
    const langTokens = (attrs.match(/data-lang=["']([^"']*)["']/)?.[1] ?? "")
      .toLowerCase()
      .split(/\s+/);
    const href = attrs.match(/href=["']([^"']+)["']/)?.[1];
    if (!href) continue;
    const url = new URL(decodeHtmlEntities(href), WCO_ORIGIN);
    if (
      url.origin !== WCO_ORIGIN ||
      !new RegExp(`-episode-${episode}-english-(?:dubbed|subbed)$`).test(
        url.pathname,
      ) ||
      // Specials reuse the episode number but are not the requested episode.
      /-special-/.test(url.pathname)
    )
      continue;
    const rawSeason = attrs.match(/data-season=["']s(\d+)-/)?.[1];
    const season = rawSeason ? Number.parseInt(rawSeason, 10) : null;
    const url2 = url.href;
    if (langTokens.includes("sub"))
      entries.push({ lang: "sub", season, url: url2 });
    // "Multi" audio carries an English dub alongside the original track.
    if (langTokens.includes("dub") || langTokens.includes("multi"))
      entries.push({ lang: "dub", season, url: url2 });
  }

  const pick = (lang: "sub" | "dub"): string | undefined => {
    const candidates = entries.filter((entry) => entry.lang === lang);
    if (candidates.length === 0) return undefined;
    const targeted =
      targetSeason === null
        ? []
        : candidates.filter((entry) => entry.season === targetSeason);
    const pool = [...targeted];
    if (targetSeason === null) {
      pool.push(...candidates);
    } else if (targeted.length === 0 && !requireTaggedSeason) {
      pool.push(...candidates.filter((entry) => entry.season === null));
    }
    const unique = [...new Set(pool.map((entry) => entry.url))];
    // Distinct URLs for the same episode mean several seasons are in play; the
    // caller must supply the season to choose safely.
    if (unique.length > 1)
      throw new Error("WCO episode is ambiguous across seasons");
    return unique[0];
  };

  const links: Partial<Record<"sub" | "dub", string>> = {};
  const sub = pick("sub");
  const dub = pick("dub");
  if (sub) links.sub = sub;
  if (dub) links.dub = dub;
  return links;
};

export const extractWcoStreams = (payload: unknown) => {
  if (!payload || typeof payload !== "object") return [];
  const data = payload as Record<string, unknown>;
  if (typeof data.server !== "string" || !isWcoUrl(data.server)) return [];
  const server = data.server;
  return (
    [
      ["fhd", "1080p"],
      ["hd", "720p"],
      ["enc", "576p"],
    ] as const
  ).flatMap(([key, label]) => {
    const token = data[key];
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{1,4096}$/.test(token))
      return [];
    const url = new URL("/getvid", server);
    url.searchParams.set("evid", token);
    return [{ label, url: url.href }];
  });
};

/** Cloudflare interstitial bodies that mean the page never rendered. */
const WCO_CHALLENGE_PATTERN = /Just a moment|Attention Required/i;

const isUsableWcoHtml = (status: number, text: string): boolean =>
  status === 200 && text.length > 500 && !WCO_CHALLENGE_PATTERN.test(text);

export async function scrapeWco(
  input: AnimeScrapeInput,
): Promise<AnimeScrapeResult> {
  const providerId = "wco" as const;
  try {
    const getText = async (url: string, referer = WCO_ORIGIN, ajax = false) => {
      if (!isWcoUrl(url)) throw new Error("Untrusted WCO endpoint");
      const isCatalogHost = new URL(url).hostname === "www.wco.tv";
      const headers = {
        Referer: referer,
        "User-Agent": PRODUCT_USER_AGENT,
        ...(ajax ? { "X-Requested-With": "XMLHttpRequest" } : {}),
      };
      let page: { status: number; text: string } | null = null;
      try {
        const response = await scrapeFetch(url, {
          redirect: "follow",
          signal: input.signal,
          timeoutMs: 12_000,
          retryAttempts: 1,
          headers,
        });
        const text = await readBoundedText(response, PAGE_LIMIT);
        // Catalog pages must be the real HTML, not a Cloudflare interstitial;
        // the embed/CDN hosts return short JSON payloads that are still valid.
        if (
          isCatalogHost
            ? isUsableWcoHtml(response.status, text)
            : response.ok && text.length > 0
        ) {
          return text;
        }
        page = { status: response.status, text };
      } catch {
        page = null;
      }
      // www.wco.tv sits behind a Cloudflare challenge; the embed/CDN hosts do
      // not, so only pay the FlareSolverr cost for the catalog pages.
      if (!ajax && isCatalogHost) {
        const session = await flareSolverrAcquireSession();
        const flared = await flareSolverrGetResult(
          url,
          45_000,
          session ?? undefined,
        );
        if (flared.ok && isUsableWcoHtml(flared.status, flared.body)) {
          return flared.body;
        }
        if (!flared.ok && flared.reason === "challenge_failed") {
          await flareSolverrInvalidateSession();
        }
      }
      if (page) throw new Error(`WCO request failed (${page.status})`);
      throw new Error("WCO request failed (network)");
    };
    const { searchQueries, matchTitles } =
      await resolveAnimeSearchContext(input);
    const seasonTitleSuffix =
      /[\s:-]+(?:season\s+\d{1,2}|\d{1,2}(?:st|nd|rd|th)\s+season|(?:the\s+)?final\s+season)$/i;
    const baseTitles = matchTitles
      .filter((title) => seasonTitleSuffix.test(title))
      .map((title) => title.replace(seasonTitleSuffix, "").trim());
    const targetSeason =
      wcoSeasonFromTitles([...matchTitles, input.query ?? ""]) ??
      (baseTitles.length > 0 && input.tmdb?.mediaType === "tv"
        ? input.tmdb.seasonNumber
        : undefined);
    let seriesHtml: string | null = null;
    let combined = false;
    let lookupError: Error | null = null;
    const catalogLabels: string[] = [];
    const catalogQueries = [
      ...searchQueries.slice(0, 3).map((title) => ({ title, combined: false })),
      ...(targetSeason && targetSeason > 1
        ? [...new Set(baseTitles)].map((title) => ({ title, combined: true }))
        : []),
    ];
    for (const candidate of catalogQueries) {
      const { title } = candidate;
      const slug = title
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/['’]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      if (!slug) continue;
      const html = await getText(`${WCO_ORIGIN}/anime/${slug}`).catch(
        (error: unknown) => {
          lookupError =
            error instanceof Error
              ? error
              : new Error("WCO catalog request failed");
          return null;
        },
      );
      const heading = html?.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1];
      const label = decodeHtmlEntities(
        heading?.replace(/<[^>]*>/g, "").trim() ?? "",
      );
      catalogLabels.push(label);
      if (
        html &&
        isExactAnimeTitleMatch(
          label,
          candidate.combined ? [title] : matchTitles,
        )
      ) {
        seriesHtml = html;
        combined = candidate.combined;
        break;
      }
    }
    if (!seriesHtml && lookupError) throw lookupError;
    if (!seriesHtml)
      return {
        ok: false,
        providerId,
        unavailable: true,
        error: `WCO exact title match not found (${catalogLabels.join("; ")})`,
      };
    const links = extractWcoEpisodeLinks(
      seriesHtml,
      input.episodeNumber,
      targetSeason ?? 1,
      combined,
    );
    const resolveVersion = async (episodeUrl: string | undefined) => {
      if (!episodeUrl) return null;
      const page = decodeWcoEmbedHtml(await getText(episodeUrl));
      const embed = [...page.matchAll(/<iframe\b[^>]*src=["']([^"']+)["']/gi)]
        .map((match) => decodeHtmlEntities(match[1] ?? ""))
        .find(
          (url) =>
            isWcoUrl(url) &&
            new URL(url).origin === EMBED_ORIGIN &&
            new URL(url).pathname === "/inc/embed/index.php",
        );
      if (!embed) throw new Error("WCO player missing");
      const playerUrl = new URL(embed);
      playerUrl.pathname = "/inc/embed/video-js.php";
      const player = await getText(playerUrl.href, episodeUrl);
      const endpoint = player.match(
        /\$\.getJSON\(["']([^"']*\/getvidlink\.php\?[^"']+)["']/,
      )?.[1];
      if (!endpoint) throw new Error("WCO stream lookup missing");
      const lookupUrl = new URL(decodeHtmlEntities(endpoint), EMBED_ORIGIN);
      if (
        lookupUrl.origin !== EMBED_ORIGIN ||
        lookupUrl.pathname !== "/inc/embed/getvidlink.php"
      )
        throw new Error("Untrusted WCO lookup");
      const sources = extractWcoStreams(
        JSON.parse(await getText(lookupUrl.href, playerUrl.href, true)),
      );
      const streams = (
        await Promise.all(
          sources.map(async (source) => {
            try {
              const resolved: unknown = JSON.parse(
                await getText(`${source.url}&json`, playerUrl.href),
              );
              if (typeof resolved !== "string" || !isWcoUrl(resolved))
                return null;
              return { ...source, url: resolved };
            } catch {
              return null;
            }
          }),
        )
      ).filter(
        (source): source is NonNullable<typeof source> => source !== null,
      );
      const primary = streams[0];
      if (!primary) throw new Error("WCO returned no media");
      return {
        url: primary.url,
        height: Number.parseInt(primary.label),
        qualities: streams.slice(1),
      };
    };
    const [sub, dub] = await Promise.all([
      resolveVersion(links.sub).catch(() => null),
      resolveVersion(links.dub).catch(() => null),
    ]);
    const primary = input.translationType === "dub" ? dub : (sub ?? dub);
    if (!primary)
      return {
        ok: false,
        providerId,
        error: "WCO requested audio unavailable",
      };
    const lang = primary === dub ? "en" : "ja";
    return {
      ok: true,
      providerId,
      streamKind: "mp4",
      streamUrl: primary.url,
      referer: `${EMBED_ORIGIN}/`,
      qualities: primary.qualities,
      audioVersions: buildSubDubAudioVersions({ sub, dub }),
      defaultAudioLang: lang,
      preferredAudioLang: lang,
      maxVideoHeight: primary.height,
    };
  } catch (error) {
    return {
      ok: false,
      providerId,
      error: error instanceof Error ? error.message : "WCO scrape failed",
    };
  }
}
