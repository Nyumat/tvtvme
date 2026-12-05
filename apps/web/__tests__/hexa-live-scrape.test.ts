import { afterAll, describe, expect, it } from "vitest";

import { resetHexaWasmSessionForTests } from "@/lib/scrape/hexa-wasm-session";

describe.runIf(process.env.HEXA_LIVE_SCRAPE === "1")("hexa live scrape", () => {
  afterAll(async () => {
    await resetHexaWasmSessionForTests();
  });

  it("scrapeProvider hexa movie 550 returns a validated stream", async () => {
    const { scrapeProvider } = await import("@/lib/scrape");
    const result = await scrapeProvider("hexa", {
      mediaType: "movie",
      tmdbId: 550,
    });

    if (!result.ok) {
      throw new Error(result.error ?? "hexa scrape failed");
    }
    expect(result.streamUrl).toMatch(/^https?:\/\//);
    expect(result.validated).toBe(true);
  }, 180_000);
});
