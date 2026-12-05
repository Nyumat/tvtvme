import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/cap/access", () => ({ allowsCapProtectedAccess: vi.fn() }));
vi.mock("@/lib/scrape", () => ({ scrapeProvider: vi.fn() }));
vi.mock("@/lib/scrape/anime", () => ({
  scrapeAnimeProvider: vi.fn(),
  scrapeAllAnimeProviders: vi.fn(),
}));
vi.mock("@/lib/flags/site-flags-server", () => ({ getSiteFlags: vi.fn() }));
vi.mock("@/lib/scrape/playback", () => ({
  buildScrapePlayUrl: () => "/api/scrape/play/sealed/asset",
  sealScrapePlaybackCatalog: (value: unknown) => value,
}));
vi.mock("@/lib/scrape/subtitles", () => ({ discoverScrapeSubtitles: vi.fn() }));
vi.mock("@/lib/scrape/anime/resolve-subtitle-tmdb-lookup", () => ({
  resolveAnimeSubtitleTmdbLookup: vi.fn(),
}));

import { allowsCapProtectedAccess } from "@/lib/cap/access";
import { getDefaultSiteFlags } from "@/lib/flags/site-flags";
import { getSiteFlags } from "@/lib/flags/site-flags-server";
import { scrapeAnimeProvider } from "@/lib/scrape/anime";
import { resolveAnimeSubtitleTmdbLookup } from "@/lib/scrape/anime/resolve-subtitle-tmdb-lookup";
import {
  handleScrapePost,
  handleScrapeSubtitlesPost,
} from "@/lib/scrape/api-handlers";
import { discoverScrapeSubtitles } from "@/lib/scrape/subtitles";

const anime = { mediaKind: "anime", anilistId: 16498, episodeNumber: 2 };
const tmdb = {
  mediaType: "tv" as const,
  tmdbId: 1429,
  seasonNumber: 1,
  episodeNumber: 2,
};
const request = (body: unknown, signal?: AbortSignal) => {
  const req = new Request("http://localhost/api/scrape/subtitles", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
  // happy-dom's AbortSignal fails undici's RequestInit instanceof check.
  if (signal) {
    Object.defineProperty(req, "signal", { configurable: true, value: signal });
  }
  return req;
};

describe("deferred anime subtitle discovery", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(allowsCapProtectedAccess).mockResolvedValue(true);
    vi.mocked(getSiteFlags).mockResolvedValue(getDefaultSiteFlags());
    vi.mocked(discoverScrapeSubtitles).mockResolvedValue({
      status: "unavailable",
      subtitles: [],
      providers: [],
    });
  });

  it("marks successful anime playback for deferred enrichment without mapping first", async () => {
    vi.mocked(scrapeAnimeProvider).mockResolvedValue({
      ok: true,
      providerId: "wco",
      streamKind: "hls",
      streamUrl: "https://media.example/master.m3u8",
      validated: true,
    });
    const response = await handleScrapePost(
      request({ ...anime, providerId: "wco" }),
    );
    expect(await response.json()).toMatchObject({
      ok: true,
      playUrl: "/api/scrape/play/sealed/asset",
      subtitlesDeferred: true,
    });
    expect(resolveAnimeSubtitleTmdbLookup).not.toHaveBeenCalled();
    expect(discoverScrapeSubtitles).not.toHaveBeenCalled();
  });

  it("resolves anime coordinates in the separate subtitle request", async () => {
    vi.mocked(resolveAnimeSubtitleTmdbLookup).mockResolvedValue(tmdb);
    const req = request(anime);
    const response = await handleScrapeSubtitlesPost(req);
    expect(response.status).toBe(200);
    expect(resolveAnimeSubtitleTmdbLookup).toHaveBeenCalledWith(anime);
    expect(discoverScrapeSubtitles).toHaveBeenCalledWith({
      ...tmdb,
      signal: req.signal,
    });
  });

  it("retains direct TMDB subtitle lookup without resolving anime mappings", async () => {
    await handleScrapeSubtitlesPost(request(tmdb));
    expect(resolveAnimeSubtitleTmdbLookup).not.toHaveBeenCalled();
    expect(discoverScrapeSubtitles).toHaveBeenCalledWith(
      expect.objectContaining(tmdb),
    );
  });

  it("returns valid empty discovery when anime has no mapping", async () => {
    vi.mocked(resolveAnimeSubtitleTmdbLookup).mockResolvedValue(null);
    const response = await handleScrapeSubtitlesPost(request(anime));
    expect(await response.json()).toMatchObject({
      ok: true,
      status: "unavailable",
      subtitles: [],
    });
    expect(discoverScrapeSubtitles).not.toHaveBeenCalled();
  });

  it.each(["denied", "invalid", "cancelled"] as const)(
    "rejects %s discovery before mapping",
    async (kind) => {
      vi.mocked(allowsCapProtectedAccess).mockResolvedValue(kind !== "denied");
      const controller = new AbortController();
      if (kind === "cancelled") controller.abort();
      const response = await handleScrapeSubtitlesPost(
        request(
          kind === "invalid" ? { ...anime, episodeNumber: -1 } : anime,
          controller.signal,
        ),
      );
      expect(response.status).toBe(
        kind === "denied" ? 403 : kind === "invalid" ? 400 : 499,
      );
      expect(resolveAnimeSubtitleTmdbLookup).not.toHaveBeenCalled();
      expect(discoverScrapeSubtitles).not.toHaveBeenCalled();
    },
  );

  it("isolates mapping failures from source lookup", async () => {
    vi.mocked(resolveAnimeSubtitleTmdbLookup).mockRejectedValue(
      new Error("offline"),
    );
    const response = await handleScrapeSubtitlesPost(request(anime));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      ok: false,
      status: "failed",
      subtitles: [],
    });
    expect(discoverScrapeSubtitles).not.toHaveBeenCalled();
  });
});
