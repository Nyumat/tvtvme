import "server-only";

import { prepareCatalogRowItemsForRsc } from "@/lib/server/prepare-catalog-row-items";
import type { CatalogShowcaseRow } from "@/components/catalog/catalog-genre-rail";
import { fetchCatalogShowcaseRows } from "@/lib/catalog-showcase-fetch";
import { withCanonicalCatalogHrefs } from "@/lib/server/catalog-canonical-hrefs";
import { applyCatalogHourCacheLife } from "@/lib/server/route-cache-life";
import { TMDB_WATCH_REGION } from "@/lib/constants";

export async function loadCatalogShowcaseRows(
  pageKey: "movies" | "tv",
  excludeIds: number[] = [],
): Promise<CatalogShowcaseRow[]> {
  "use cache";
  applyCatalogHourCacheLife();

  const enriched = await withCanonicalCatalogHrefs(
    await fetchCatalogShowcaseRows(pageKey, TMDB_WATCH_REGION, excludeIds),
    pageKey === "movies" ? "movie" : "tv",
  );

  return Promise.all(
    enriched.map(async (row) => ({
      ...row,
      items: await prepareCatalogRowItemsForRsc(row.items),
    })),
  );
}
