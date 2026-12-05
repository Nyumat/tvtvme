/** Existing local server only. Usage: node scripts/benchmark-scrape-api.mjs [rounds] */
import { writeFileSync } from "node:fs";
const rounds = Number(process.argv[2] ?? 3);
if (!Number.isInteger(rounds) || rounds < 1 || rounds > 10)
  throw new Error("rounds must be 1..10");
const rows = [];
for (let round = 1; round <= rounds; round++) {
  for (const input of [
    { mediaType: "movie", tmdbId: 10947 },
    { mediaType: "tv", tmdbId: 42009, seasonNumber: 3, episodeNumber: 1 },
  ]) {
    const started = performance.now();
    try {
      const response = await fetch("http://localhost:3000/api/scrape", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mediaKind: "tmdb",
          providerId: "vidrock",
          ...input,
        }),
        signal: AbortSignal.timeout(60_000),
      });
      const body = await response.json();
      const row = {
        ...input,
        round,
        ms: Math.round(performance.now() - started),
        status: response.status,
        ok: body.ok === true,
        error: body.error,
      };
      rows.push(row);
      console.log(JSON.stringify(row));
    } catch (error) {
      const row = {
        ...input,
        round,
        ms: Math.round(performance.now() - started),
        error: error instanceof Error ? error.message : String(error),
      };
      rows.push(row);
      console.log(JSON.stringify(row));
    }
  }
}
writeFileSync(
  "/tmp/tvtvme-scrape-api-benchmark.json",
  JSON.stringify(rows, null, 2),
);
