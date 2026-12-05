#!/usr/bin/env node
import { config as loadEnv } from "dotenv";
import { resolve } from "node:path";
loadEnv({ path: resolve(process.cwd(), ".env") });
loadEnv({ path: resolve(process.cwd(), ".env.local"), override: true });

const TMDB_ID = 900667;
const ANILIST_ID = 141902;
const QUERY = "One Piece Film Red";

const { scrapeFetchText } = await import("../lib/scrape/fetch.ts");
const { scrapeVixsrc } = await import("../lib/scrape/providers/vixsrc.ts");
const { scrapeKyren } = await import("../lib/scrape/anime/providers/kyren.ts");
const { scrapeAllmanga } = await import(
  "../lib/scrape/anime/providers/allmanga.ts"
);
const { scrapeAnimepahe } = await import(
  "../lib/scrape/anime/providers/animepahe.ts"
);
const { resolveAnimeSearchQueries } = await import(
  "../lib/scrape/anime/anilist-meta.ts"
);

console.log("Proxy:", process.env.SCRAPE_PROXY_URL ?? "(none)");
console.log("VPN control:", process.env.SCRAPE_VPN_CONTROL_URL ?? "(none)");
console.log("Flaresolverr:", process.env.FLARESOLVERR_URL ?? "(none)\n");

// --- vixsrc ---
console.log("\n=== VIXSRC ===");
const vxUrl = `https://vixsrc.to/api/movie/${TMDB_ID}`;
const vx = await scrapeFetchText(vxUrl, {
  Accept: "application/json",
  Referer: "https://vixsrc.to/",
  Origin: "https://vixsrc.to",
});
console.log("api status:", vx.status, "body:", vx.text.slice(0, 200));
const vxScrape = await scrapeVixsrc({ mediaType: "movie", tmdbId: TMDB_ID });
console.log("scrapeVixsrc:", vxScrape.ok ? "OK" : vxScrape.error);
// try fight club for comparison
const fc = await scrapeFetchText("https://vixsrc.to/api/movie/550", {
  Accept: "application/json",
  Referer: "https://vixsrc.to/",
  Origin: "https://vixsrc.to",
});
console.log("Fight Club api:", fc.status);

// --- kyren ---
console.log("\n=== KYREN ===");
const ky = await scrapeKyren({
  anilistId: ANILIST_ID,
  episodeNumber: 1,
  query: QUERY,
});
console.log("scrapeKyren:", ky.ok ? "OK" : ky.error);

// --- allmanga ---
console.log("\n=== ALLMANGA ===");
const am = await scrapeAllmanga({
  anilistId: ANILIST_ID,
  episodeNumber: 1,
  query: QUERY,
});
console.log("scrapeAllmanga:", am.ok ? "OK" : am.error);

const expected = await resolveAnimeSearchQueries({
  anilistId: ANILIST_ID,
  episodeNumber: 1,
  query: QUERY,
});
console.log("expected titles:", expected);

// --- animepahe ---
console.log("\n=== ANIMEPAHE ===");
for (const origin of ["https://animepahe.ch", "https://animepahe.ng"]) {
  for (const q of expected) {
    const search = await scrapeFetchText(
      `${origin}/api?m=search&q=${encodeURIComponent(q)}`,
      { Referer: `${origin}/` },
    );
    console.log(
      `${origin} search "${q}":`,
      search.status,
      search.text.slice(0, 400),
    );
  }
}
const ap = await scrapeAnimepahe({
  anilistId: ANILIST_ID,
  episodeNumber: 1,
  query: QUERY,
});
console.log("scrapeAnimepahe:", ap.ok ? "OK" : ap.error);
