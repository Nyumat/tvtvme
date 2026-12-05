import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/scrape/anime/providers/wco", () => ({ scrapeWco: vi.fn() }));
vi.mock("@/lib/scrape/playback-probe", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/scrape/playback-probe")>();
  return { ...actual, probeScrapePlaybackPath: vi.fn() };
});
vi.mock("@/lib/scrape/subtitles", () => ({
  fetchScrapeFallbackSubtitles: vi.fn(),
}));
vi.mock("@/lib/scrape/hls-track-capabilities", () => ({
  attachHlsTrackCapabilities: vi.fn(),
}));
vi.mock("@/lib/scrape/anime/resolve-subtitle-tmdb-lookup", () => ({
  resolveAnimeSubtitleTmdbLookup: vi.fn(),
}));

import { scrapeAnimeProvider } from "@/lib/scrape/anime";
import { scrapeWco } from "@/lib/scrape/anime/providers/wco";
import { probeScrapePlaybackPath } from "@/lib/scrape/playback-probe";
import { fetchScrapeFallbackSubtitles } from "@/lib/scrape/subtitles";
import { attachHlsTrackCapabilities } from "@/lib/scrape/hls-track-capabilities";
import { resolveAnimeSubtitleTmdbLookup } from "@/lib/scrape/anime/resolve-subtitle-tmdb-lookup";

const input = { anilistId: 16498, episodeNumber: 1 };

describe("anime playback critical path", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("returns validated playback and provider tracks without optional enrichment", async () => {
    vi.mocked(scrapeWco).mockResolvedValue({
      ok: true,
      providerId: "wco",
      streamUrl: "https://media.example/master.m3u8",
      streamKind: "hls",
      validated: true,
      subtitles: [{ lang: "English", url: "https://media.example/en.vtt" }],
    });
    const result = await scrapeAnimeProvider("wco", input);
    expect(result).toMatchObject({
      ok: true,
      subtitles: [{ lang: "English" }],
    });
    expect(resolveAnimeSubtitleTmdbLookup).not.toHaveBeenCalled();
    expect(fetchScrapeFallbackSubtitles).not.toHaveBeenCalled();
    expect(attachHlsTrackCapabilities).not.toHaveBeenCalled();
    expect(probeScrapePlaybackPath).not.toHaveBeenCalled();
  });

  it("still rejects unvalidated sources whose playback path fails", async () => {
    vi.mocked(scrapeWco).mockResolvedValue({
      ok: true,
      providerId: "wco",
      streamUrl: "https://media.example/episode.mp4",
      streamKind: "mp4",
      referer: "https://provider.example",
      cookies: "session=opaque",
    });
    vi.mocked(probeScrapePlaybackPath).mockResolvedValue(false);
    const controller = new AbortController();
    const result = await scrapeAnimeProvider("wco", {
      ...input,
      signal: controller.signal,
    });
    expect(result).toMatchObject({
      ok: false,
      error: "Stream failed playback-path probe",
    });
    expect(probeScrapePlaybackPath).toHaveBeenCalledWith(
      expect.objectContaining({ cookies: "session=opaque" }),
      "mp4",
      { signal: controller.signal },
    );
  });

  it("does not scrape a cancelled episode", async () => {
    const controller = new AbortController();
    controller.abort();
    expect(
      await scrapeAnimeProvider("wco", { ...input, signal: controller.signal }),
    ).toMatchObject({ ok: false });
    expect(scrapeWco).not.toHaveBeenCalled();
  });
});
