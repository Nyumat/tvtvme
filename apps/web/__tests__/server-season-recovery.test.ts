import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/anime/tmdb-split-cour-season", () => ({
  fetchTmdbSplitCourMergedSeasonDetails: async () => null,
}));
vi.mock("@/lib/anilist-tv-detail", () => ({
  getCachedAnilistTvAllSeasons: vi.fn(),
  getCachedAnilistTvSeasonDetails: vi.fn(),
}));
vi.mock("@/lib/server/tmdb-response-cache", () => ({
  getCachedTmdbResponse: ({ load }: { load: () => Promise<unknown> }) => load(),
  tmdbTvCacheTag: (id: string) => `tmdb:tv:${id}`,
}));

import {
  getCachedAllSeasonDetailsForShow,
  resolveTmdbSeasonDetails,
} from "@/lib/server/tvshow-api";
import type { Season } from "@/lib/domain/typings";

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("server season recovery", () => {
  it("rejects upstream outages and recovers while preserving real 404s", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ season_number: 1, episodes: [] }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    await expect(resolveTmdbSeasonDetails("123", 1)).rejects.toThrow("503");
    await expect(resolveTmdbSeasonDetails("123", 1)).resolves.toMatchObject({
      season_number: 1,
      episodes: [],
    });
    await expect(resolveTmdbSeasonDetails("123", 999)).resolves.toBeNull();
  });

  it.each([{}, { season_number: 1 }, { season_number: 1, episodes: null }])(
    "rejects malformed HTTP 200 seasons (%j)",
    async (raw) => {
      fetchMock.mockResolvedValueOnce(Response.json(raw));
      await expect(resolveTmdbSeasonDetails("123", 1)).rejects.toThrow(
        "Invalid TMDB",
      );
    },
  );

  it("keeps transport failures out of the combined season cache", async () => {
    const failure = new TypeError("fetch failed");
    fetchMock
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce(Response.json({ season_number: 1, episodes: [] }));
    const seasons = [{ season_number: 1, episode_count: 1 }] as Season[];
    await expect(getCachedAllSeasonDetailsForShow("123", seasons)).rejects.toBe(
      failure,
    );
    await expect(
      getCachedAllSeasonDetailsForShow("123", seasons),
    ).resolves.toMatchObject({ 1: { season_number: 1 } });
  });
});
