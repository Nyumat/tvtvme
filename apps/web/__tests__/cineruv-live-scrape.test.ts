import { describe, expect, it } from "vitest";

describe.runIf(process.env.CINERUV_LIVE === "1")("cineruv live scrape", () => {
  it("scrapeProvider cineruv returns a validated Thunderstruck stream", async () => {
    const { scrapeProvider } = await import("@/lib/scrape");
    const result = await scrapeProvider("cineruv", {
      mediaType: "movie",
      tmdbId: 119738,
    });

    if (!result.ok) {
      throw new Error(result.error);
    }
    expect(result.streamUrl).toMatch(/^https?:\/\//);
    expect(result.validated).toBe(true);
    expect(result.providerId).toBe("cineruv");
    expect(result.referer).toMatch(/cineruv\.website|movenerds\.space/);
  }, 60_000);
});
