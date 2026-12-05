import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/scrape/fetch", () => ({ scrapeFetchText: vi.fn() }));
import { scrapeFetchText } from "@/lib/scrape/fetch";
import {
  discoverScrapeSubtitles,
  clearSubtitleDiscoveryCache,
  parseSub1x2SubtitleEntries,
  parseVdrkCatalogSubtitleEntries,
} from "@/lib/scrape/subtitles";
import { dedupeSubtitles } from "@/lib/scrape/linked-config";
const input = { mediaType: "movie" as const, tmdbId: 680 };
const response = (rows: unknown) => ({
  status: 200,
  text: JSON.stringify(rows),
});
describe("isolated subtitle discovery", () => {
  beforeEach(() => {
    vi.mocked(scrapeFetchText).mockReset();
    clearSubtitleDiscoveryCache();
  });
  it("retains successful catalog when another throws", async () => {
    vi.mocked(scrapeFetchText)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(
        response([
          { label: "English", file: "https://cache.vdrk.site/en.vtt" },
        ]),
      );
    const result = await discoverScrapeSubtitles(input);
    expect(result.status).toBe("partial");
    expect(result.subtitles[0]).toMatchObject({
      lang: "English",
      language: "en",
      provenance: "vidrock",
      timeline: "unknown",
    });
    expect(result.providers[0]).toMatchObject({
      status: "failed",
      reason: "network",
    });
  });
  it("retains both catalogs and language variants", async () => {
    vi.mocked(scrapeFetchText)
      .mockResolvedValueOnce(response([{ label: "French", url: "/fr.vtt" }]))
      .mockResolvedValueOnce(
        response([
          { label: "English", file: "https://cache.vdrk.site/en.vtt" },
          { label: "English Hi2", file: "https://cache.vdrk.site/en2.vtt" },
        ]),
      );
    const result = await discoverScrapeSubtitles(input);
    expect(result.status).toBe("available");
    expect(result.subtitles.map((track) => track.language)).toEqual([
      "fr",
      "en",
      "en",
    ]);
    expect(result.subtitles[2]).toMatchObject({
      label: "English Hi2",
      hearingImpaired: true,
    });
  });
  it("reports valid empty separately from invalid payload", async () => {
    vi.mocked(scrapeFetchText)
      .mockResolvedValueOnce(response([]))
      .mockResolvedValueOnce({ status: 200, text: "<html>Error</html>" });
    const result = await discoverScrapeSubtitles(input);
    expect(result.status).toBe("failed");
    expect(result.providers.map((value) => value.status)).toEqual([
      "empty",
      "failed",
    ]);
  });
  it("does not fetch for pre-aborted input", async () => {
    const controller = new AbortController();
    controller.abort();
    expect(
      (await discoverScrapeSubtitles({ ...input, signal: controller.signal }))
        .status,
    ).toBe("cancelled");
    expect(scrapeFetchText).not.toHaveBeenCalled();
  });
  it("forwards cancellation and bounded fetch policy", async () => {
    vi.mocked(scrapeFetchText).mockResolvedValue(response([]));
    await discoverScrapeSubtitles(input);
    expect(scrapeFetchText).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Object),
      expect.objectContaining({
        signal: expect.any(AbortSignal),
        timeoutMs: 8000,
        retryAttempts: 1,
        maxBytes: 1048576,
      }),
    );
  });
  it("does not erase request context during deduplication", () => {
    const base = { lang: "English", url: "https://cache.example/en.vtt" };
    expect(
      dedupeSubtitles([
        { ...base, referer: "https://one.example" },
        { ...base, referer: "https://two.example" },
        { ...base, referer: "https://one.example" },
      ]),
    ).toHaveLength(2);
  });
  it("ignores malformed individual rows without throwing", () => {
    expect(
      parseSub1x2SubtitleEntries([
        null,
        { url: 42 },
        { url: "/en.vtt", label: 3 },
      ]),
    ).toEqual([]);
    expect(
      parseVdrkCatalogSubtitleEntries([
        null,
        { file: 42 },
        { file: "https://cache.example/en.vtt", lang: 3 },
      ]),
    ).toEqual([]);
  });
});
