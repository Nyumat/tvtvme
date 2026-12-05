import { beforeEach, expect, it, vi } from "vitest";
import { mapAniListMediaToMediaItem } from "@/lib/anilist-shared";
import { enrichAnimeSearchPopularity } from "@/lib/search/anime-search-popularity";
import { tmdb } from "@/tmdb/api";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/tmdb-response-cache", () => ({
  getCachedTmdbResponse: ({ load }: { load: () => Promise<number> }) => load(),
  tmdbMovieCacheTag: (id: number) => `movie-${id}`,
  tmdbTvCacheTag: (id: number) => `tv-${id}`,
}));
vi.mock("@/tmdb/api", () => ({
  tmdb: { movie: { detail: vi.fn() }, tv: { detail: vi.fn() } },
}));

const anime = (isAniListFallback = false) => ({
  ...mapAniListMediaToMediaItem({
    id: 123,
    type: "ANIME",
    format: "TV",
    title: { english: "Example" },
    popularity: 300000,
  }),
  isAniListFallback,
});

beforeEach(() => vi.resetAllMocks());

it("uses TMDB popularity for mapped anime without changing its presentation", async () => {
  vi.mocked(tmdb.tv.detail).mockResolvedValue({ popularity: 12 } as Awaited<
    ReturnType<typeof tmdb.tv.detail>
  >);
  const item = anime();
  expect(await enrichAnimeSearchPopularity([item])).toEqual([
    { ...item, popularity: 12 },
  ]);
  expect(tmdb.tv.detail).toHaveBeenCalledWith({ id: item.id });
});
it("does not fetch or reuse audience counts for unmapped anime", async () => {
  expect((await enrichAnimeSearchPopularity([anime(true)]))[0].popularity).toBe(
    0,
  );
  expect(tmdb.tv.detail).not.toHaveBeenCalled();
});
it("uses zero when TMDB is unavailable", async () => {
  vi.mocked(tmdb.tv.detail).mockRejectedValue(new Error("offline"));
  expect((await enrichAnimeSearchPopularity([anime()]))[0].popularity).toBe(0);
});
it("uses the movie endpoint for mapped films", async () => {
  vi.mocked(tmdb.movie.detail).mockResolvedValue({ popularity: 25 } as Awaited<
    ReturnType<typeof tmdb.movie.detail>
  >);
  expect(
    (
      await enrichAnimeSearchPopularity([{ ...anime(), media_type: "movie" }])
    )[0].popularity,
  ).toBe(25);
  expect(tmdb.tv.detail).not.toHaveBeenCalled();
});
