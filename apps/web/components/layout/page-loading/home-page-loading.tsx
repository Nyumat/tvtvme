import { IndexFeatureHeroFallback } from "@/components/catalog/index-feature-hero-fallback";
import {
  CatalogRankedRowFallback,
  CatalogRowFallback,
} from "@/components/catalog/catalog-suspense-fallbacks";

/** Visible first frame while the home route itself is still streaming. */
export function HomePageLoading() {
  return (
    <div
      aria-label="Loading home page"
      aria-busy="true"
      role="region"
      className="relative z-10 min-h-screen w-full pb-16"
    >
      <div className="index-container relative z-[1] space-y-8 md:space-y-10 lg:space-y-12">
        <IndexFeatureHeroFallback />
        <CatalogRankedRowFallback bleed />
        <CatalogRowFallback bleed />
      </div>
    </div>
  );
}
