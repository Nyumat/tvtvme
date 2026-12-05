import { CatalogCategoryShowcase } from "@/components/catalog/catalog-category-showcase";
import { fetchAnimeShowcaseRows } from "@/lib/server/anime-showcase-fetch";
import { loadCatalogShowcaseRows } from "@/lib/server/catalog-showcase-server";

type CatalogShowcaseCatalog = "movies" | "tv" | "anime";

export async function CatalogCategoryShowcaseServer({
  pageKey,
  excludeIds = [],
}: {
  pageKey: CatalogShowcaseCatalog;
  excludeIds?: number[];
}) {
  if (pageKey === "anime") {
    // Prefetch only the default (first) genre row so the carousel renders in
    // the initial payload; other genres lazy-load from the API on selection.
    const tvRows = await fetchAnimeShowcaseRows("series");
    return (
      <CatalogCategoryShowcase
        pageKey={pageKey}
        excludeIds={excludeIds}
        initialRowsByKind={{ movie: null, tv: tvRows }}
      />
    );
  }

  const rows = await loadCatalogShowcaseRows(pageKey, excludeIds);

  return (
    <CatalogCategoryShowcase
      pageKey={pageKey}
      excludeIds={excludeIds}
      initialRowsByKind={
        pageKey === "movies"
          ? { movie: rows, tv: null }
          : { movie: null, tv: rows }
      }
    />
  );
}
