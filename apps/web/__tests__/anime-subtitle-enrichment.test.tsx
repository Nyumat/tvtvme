import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/cap/client", () => ({ fetchWithCapSession: mocks.fetch }));
vi.mock("@/components/providers/feature-flags-provider", () => ({
  useFeatureFlags: () => flags,
}));

import {
  useAnimePlaybackScrape,
  type AnimePlaybackScrapeInput,
} from "@/hooks/use-anime-playback-scrape";
import { getDefaultSiteFlags } from "@/lib/flags/site-flags";
import { sourceLookupCache } from "@/lib/playback/source-lookup-cache";

const flags = getDefaultSiteFlags();
flags.animeScrapeProviders = Object.fromEntries(
  Object.keys(flags.animeScrapeProviders).map((id) => [id, id === "wco"]),
);
const input: AnimePlaybackScrapeInput = {
  anime: { anilistId: 16498, episodeNumber: 1, translationType: "sub" },
  tmdb: null,
  chain: { mappingConfidence: "low", isAdultAnime: false },
};
const subtitles = [
  { lang: "English", url: "/api/scrape/play/subtitles/asset", format: "vtt" },
];

describe("anime asynchronous subtitle enrichment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sourceLookupCache.clear();
  });

  it("commits the source before optional subtitles and adds them without a new player revision", async () => {
    let finishSubtitles: (() => void) | undefined;
    mocks.fetch.mockImplementation(async (url, init) => {
      if (url === "/api/scrape/subtitles") {
        return {
          ok: true,
          json: () =>
            new Promise((resolve) => {
              finishSubtitles = () =>
                resolve({ ok: true, status: "available", subtitles });
            }),
        };
      }
      const body = JSON.parse(init.body);
      return {
        json: async () => ({
          ok: true,
          providerId: body.providerId,
          playUrl: "/api/scrape/play/episode-one/asset",
          maxVideoHeight: 1080,
          subtitlesDeferred: true,
        }),
      };
    });
    const { result } = renderHook(() => useAnimePlaybackScrape());
    act(() => result.current.startScraping(input));
    await waitFor(() => expect(result.current.status).toBe("playing"));
    await waitFor(() => expect(finishSubtitles).toBeTypeOf("function"));
    const revision = result.current.playbackRevision;
    expect(result.current.result?.subtitles).toBeUndefined();
    const call = mocks.fetch.mock.calls.find(
      ([url]) => url === "/api/scrape/subtitles",
    );
    if (!call) throw new Error("Expected deferred subtitle request");
    expect(JSON.parse(call[1].body)).toEqual({
      mediaKind: "anime",
      anilistId: 16498,
      episodeNumber: 1,
    });

    await act(async () => {
      finishSubtitles?.();
    });
    await waitFor(() =>
      expect(result.current.result?.subtitles).toHaveLength(1),
    );
    expect(result.current.playbackRevision).toBe(revision);
    expect(result.current.manifest?.url).toBe(
      "/api/scrape/play/episode-one/asset",
    );
  });

  it("discards subtitles returned for a previous episode", async () => {
    let finishOldSubtitles: (() => void) | undefined;
    mocks.fetch.mockImplementation(async (url, init) => {
      const body = JSON.parse(init.body);
      if (url === "/api/scrape/subtitles") {
        return {
          ok: true,
          json: () =>
            body.episodeNumber === 1
              ? new Promise((resolve) => {
                  finishOldSubtitles = () =>
                    resolve({ ok: true, status: "available", subtitles });
                })
              : Promise.resolve({
                  ok: true,
                  status: "unavailable",
                  subtitles: [],
                }),
        };
      }
      return {
        json: async () => ({
          ok: true,
          providerId: body.providerId,
          playUrl: `/api/scrape/play/episode-${body.episodeNumber}/asset`,
          maxVideoHeight: 1080,
          subtitlesDeferred: true,
        }),
      };
    });
    const { result } = renderHook(() => useAnimePlaybackScrape());
    act(() => result.current.startScraping(input));
    await waitFor(() => expect(finishOldSubtitles).toBeTypeOf("function"));
    act(() =>
      result.current.startScraping({
        ...input,
        anime: { ...input.anime, episodeNumber: 2 },
      }),
    );
    await waitFor(() =>
      expect(result.current.result?.playUrl).toContain("episode-2"),
    );
    await act(async () => {
      finishOldSubtitles?.();
    });
    expect(result.current.result?.playUrl).toContain("episode-2");
    expect(result.current.result?.subtitles).toBeUndefined();
  });
});
