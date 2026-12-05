import { afterEach, describe, expect, it, vi } from "vitest";

const { animeRows, catalogRows } = vi.hoisted(() => ({
  animeRows: vi.fn(),
  catalogRows: vi.fn(),
}));
vi.mock("@/lib/server/anime-showcase-fetch", () => ({
  fetchAnimeShowcaseRows: animeRows,
}));
vi.mock("@/lib/catalog-showcase-fetch", () => ({
  fetchCatalogShowcaseRows: catalogRows,
}));
vi.mock("@/lib/server/catalog-canonical-hrefs", () => ({
  withCanonicalCatalogHrefs: async (rows: unknown) => rows,
}));
vi.mock("@/lib/server/prepare-catalog-row-items", () => ({
  prepareCatalogRowItemsForRsc: async (items: unknown) => items,
}));
vi.mock("@/lib/constants", () => ({ TMDB_WATCH_REGION: "US" }));

import { GET } from "@/app/api/catalog/showcase/route";

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("showcase API recovery", () => {
  it.each(["", "&genre=Comedy"])(
    "does not publicly cache unavailable anime categories (%s)",
    async (genre) => {
      animeRows
        .mockResolvedValueOnce([
          { rowId: "action", items: [] },
          { rowId: "comedy", items: [] },
        ])
        .mockResolvedValueOnce([
          { rowId: "action", items: [{ id: 1 }] },
          { rowId: "comedy", items: [] },
        ]);
      const request = () =>
        new Request(
          `http://localhost/api/catalog/showcase?pageKey=anime-series${genre}`,
        );
      const failed = await GET(request());
      expect(failed.status).toBe(503);
      expect(failed.headers.get("cache-control")).toBe("no-store");
      const recovered = await GET(request());
      expect(recovered.status).toBe(200);
      expect((await recovered.json()).rows[0].items).toHaveLength(1);
      expect(animeRows).toHaveBeenCalledTimes(2);
    },
  );

  it("passes the requested movie genre and exclusions through", async () => {
    vi.stubEnv("TMDB_API_KEY", "test-key");
    catalogRows.mockResolvedValueOnce([]);
    await GET(
      new Request(
        "http://localhost/api/catalog/showcase?pageKey=movies&genre=Comedy&excludeIds=1,2",
      ),
    );
    expect(catalogRows).toHaveBeenCalledWith("movies", "US", [1, 2], "Comedy");
  });

  it("keeps intentional empty movie catalogs valid", async () => {
    vi.stubEnv("TMDB_API_KEY", "test-key");
    catalogRows.mockResolvedValueOnce([]);
    const response = await GET(
      new Request("http://localhost/api/catalog/showcase?pageKey=movies"),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ rows: [] });
  });
});
