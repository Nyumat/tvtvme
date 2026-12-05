import { expect, it, vi } from "vitest";
const { getProviderCatalog } = vi.hoisted(() => ({
  getProviderCatalog: vi.fn(),
}));
vi.mock("@/components/home/home-provider-genre-showcase", () => ({
  HomeProviderGenreShowcase: () => null,
}));
vi.mock("@/lib/server/provider-catalog-data", () => ({ getProviderCatalog }));
vi.mock("@/lib/server/route-cache-life", () => ({
  applyCatalogHourCacheLife: () => {
    /* empty */
  },
}));
vi.mock("@/lib/watch-providers", () => ({
  getWatchProviderBrands: async () => [{ id: 8, name: "Netflix" }],
}));
import { HomeProviderGenreShowcaseSection } from "@/components/home/home-provider-genre-showcase-section";
it("fetches only the default provider's movies", async () => {
  getProviderCatalog.mockResolvedValue({ items: [{ id: 1 }] });
  await HomeProviderGenreShowcaseSection();
  expect(getProviderCatalog).toHaveBeenCalledTimes(1);
  expect(getProviderCatalog).toHaveBeenCalledWith(
    expect.objectContaining({ id: 8 }),
    "movie",
  );
});
