import { afterEach, expect, it, vi } from "vitest";
import { fetchAniListSearchMedia } from "@/lib/search/anilist-search";
import { enrichAniListSearchCatalogItems } from "@/lib/anilist-tmdb";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/anilist-tmdb", () => ({
  enrichAniListSearchCatalogItems: vi.fn(async () => []),
}));
vi.mock("@/lib/server/anime-catalog-flow", () => ({
  resolveAnimeSearchFallbackEffect: vi.fn(),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
it.each(["friends", "ecchi"])(
  "excludes adult anime when searching %s",
  async (query) => {
    const safe = {
      id: 1,
      title: { english: "Friends" },
      type: "ANIME",
      isAdult: false,
    };
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      Response.json({
        data: {
          Page: {
            media: [
              safe,
              { ...safe, id: 2, isAdult: true },
              { ...safe, id: 3, genres: ["Hentai"] },
              { ...safe, id: 4, type: "MANGA" },
            ],
          },
        },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await fetchAniListSearchMedia(query);
    expect(
      JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).variables.isAdult,
    ).toBe(false);
    expect(enrichAniListSearchCatalogItems).toHaveBeenCalledWith([safe], 1, {
      skipIdsMoe: true,
    });
  },
);
