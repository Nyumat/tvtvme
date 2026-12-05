// @vitest-environment node
// Opt-in diagnostic: VIDROCK_BENCH=1 bunx vitest run scripts/verify-vidrock-live.test.ts
import { performance } from "node:perf_hooks";
import { expect, it, vi } from "vitest";
import { scrapeVidrock } from "../lib/scrape/providers/vidrock";

vi.mock("../lib/scrape/fetch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/scrape/fetch")>();
  return {
    ...actual,
    scrapeFetchText: async (
      ...args: Parameters<typeof actual.scrapeFetchText>
    ) => {
      const start = performance.now();
      try {
        const result = await actual.scrapeFetchText(...args);
        console.log(
          JSON.stringify({
            stage: "api",
            status: result.status,
            ms: Math.round(performance.now() - start),
          }),
        );
        return result;
      } catch (error) {
        console.log(
          JSON.stringify({
            stage: "api",
            failed: true,
            ms: Math.round(performance.now() - start),
          }),
        );
        throw error;
      }
    },
  };
});
vi.mock("../lib/scrape/playback-fetch", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../lib/scrape/playback-fetch")>();
  return {
    ...actual,
    fetchScrapePlaybackUpstream: async (
      ...args: Parameters<typeof actual.fetchScrapePlaybackUpstream>
    ) => {
      const start = performance.now();
      const host = new URL(args[0]).hostname;
      try {
        const response = await actual.fetchScrapePlaybackUpstream(...args);
        console.log(
          JSON.stringify({
            stage: "upstream",
            host,
            status: response.status,
            range: Boolean(args[2]?.rangeHeader),
            ms: Math.round(performance.now() - start),
          }),
        );
        return response;
      } catch (error) {
        console.log(
          JSON.stringify({
            stage: "upstream",
            host,
            failed: true,
            ms: Math.round(performance.now() - start),
          }),
        );
        throw error;
      }
    },
  };
});

it.skipIf(process.env.VIDROCK_BENCH !== "1")(
  "validates live VidRock movie and TV through actual playback egress",
  async () => {
    const outcomes: boolean[] = [];
    for (const input of [
      { mediaType: "movie" as const, tmdbId: 10947 },
      {
        mediaType: "tv" as const,
        tmdbId: 42009,
        seasonNumber: 3,
        episodeNumber: 1,
      },
    ]) {
      const start = performance.now();
      const result = await scrapeVidrock({
        ...input,
        signal: AbortSignal.timeout(20_000),
      });
      console.log(
        JSON.stringify({
          title: input.mediaType,
          ok: result.ok,
          ms: Math.round(performance.now() - start),
        }),
      );
      outcomes.push(result.ok);
    }
    expect(outcomes).toEqual([true, true]);
  },
  45_000,
);
