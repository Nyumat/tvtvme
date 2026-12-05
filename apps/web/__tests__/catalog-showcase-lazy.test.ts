import { beforeEach, describe, expect, it, vi } from "vitest";

const { movie, tv } = vi.hoisted(() => ({ movie: vi.fn(), tv: vi.fn() }));
vi.mock("@/tmdb/api", () => ({ tmdb: { discover: { movie, tv } } }));
vi.mock("@/lib/server/cached-catalog-calendar", () => ({
  getCachedTodayIsoDateUtc: async () => "2026-10-25",
}));
import { fetchCatalogShowcaseRows } from "@/lib/catalog-showcase-fetch";

beforeEach(() => {
  vi.clearAllMocks();
  const results = Array.from({ length: 60 }, (_, index) => ({
    id: index + 1,
    title: `Movie ${index}`,
    name: `Show ${index}`,
    release_date: "2020-01-01",
    first_air_date: "2020-01-01",
    poster_path: "/poster.jpg",
    genre_ids: [28],
    adult: false,
  }));
  movie.mockResolvedValue({ results });
  tv.mockResolvedValue({ results });
});

describe("lazy catalog genres", () => {
  it.each(["movies", "tv"] as const)(
    "loads only the default %s genre",
    async (kind) => {
      const rows = await fetchCatalogShowcaseRows(kind, "US", [1]);
      expect(rows).toHaveLength(kind === "movies" ? 18 : 13);
      expect(rows[0].items).toHaveLength(20);
      expect(rows[0].items.some((item) => item.id === 1)).toBe(false);
      expect(rows.slice(1).every((row) => row.items.length === 0)).toBe(true);
      const calls = kind === "movies" ? movie : tv;
      expect(calls).toHaveBeenCalledTimes(1);
      expect(calls.mock.calls[0][0].with_genres).toBe(
        kind === "movies" ? "28" : "10759",
      );
      expect(kind === "movies" ? tv : movie).not.toHaveBeenCalled();
    },
  );
  it("fetches only the requested genre", async () => {
    const rows = await fetchCatalogShowcaseRows("movies", "US", [], "Comedy");
    expect(
      rows.filter((row) => row.items.length > 0).map((row) => row.title),
    ).toEqual(["Comedy"]);
    expect(movie).toHaveBeenCalledTimes(1);
    expect(movie.mock.calls[0][0].with_genres).toBe("35");
  });
});
