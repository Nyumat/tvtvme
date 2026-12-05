"use client";

import { CatalogCarouselTileSkeleton } from "@/components/catalog/catalog-card-skeletons";
import {
  carouselItemClassName,
  useCatalogCardStyle,
} from "@/lib/catalog-card-presentation";
import { cn } from "@/lib/utils";

type RowFallbackProps = { bleed?: boolean };

/**
 * Height-reserving row placeholder. Independent rows used to reveal quietly
 * (render `null`), which collapses them to zero height and shifts every row
 * below once data arrives — breaking scroll restoration when a user returns to
 * a card below a late-loading row (e.g. "Because you watched").
 */
function ReservedRowSkeleton({ bleed = false }: RowFallbackProps) {
  const catalogCardStyle = useCatalogCardStyle();
  return (
    <section aria-hidden className={cn(bleed && "index-bleed")}>
      <div
        className={cn(
          "mb-4 flex items-center gap-2.5",
          bleed ? "index-rail-padding" : "px-1 md:px-0",
        )}
      >
        <span className="h-[1.2em] w-1 shrink-0 bg-pink-500" />
        <div className="h-7 w-48 animate-pulse rounded-md bg-white/10 md:h-8 md:w-64" />
      </div>
      <div className={cn("overflow-hidden", bleed && "index-rail-padding")}>
        <div className="flex -ml-3 lg:-ml-4">
          {Array.from({ length: 8 }).map((_, index) => (
            <div
              key={index}
              className={cn(
                carouselItemClassName(catalogCardStyle),
                "shrink-0",
              )}
            >
              <CatalogCarouselTileSkeleton style={catalogCardStyle} />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// Primary results retain the current route; independent rows reveal quietly.
export const CatalogGridFallback = (_props: RowFallbackProps = {}) => null;
export const CatalogRowFallback = ({ bleed }: RowFallbackProps = {}) => (
  <ReservedRowSkeleton bleed={bleed} />
);
export const CatalogRankedRowFallback = ({ bleed }: RowFallbackProps = {}) => (
  <ReservedRowSkeleton bleed={bleed} />
);
export const CatalogShowcaseRowFallback = (_props: RowFallbackProps = {}) =>
  null;
export const RecentlyWatchedRowFallback = ({
  bleed,
}: RowFallbackProps = {}) => <ReservedRowSkeleton bleed={bleed} />;
export const HomeProviderRailFallback = (_props: RowFallbackProps = {}) => (
  <ReservedRowSkeleton />
);
export const CatalogHeroPairFallback = (_props: RowFallbackProps = {}) => null;
export const CatalogSpotlightFallback = (_props: RowFallbackProps = {}) => null;
export const CatalogCollectionsFallback = (_props: RowFallbackProps = {}) =>
  null;
export const TrendingSpotlightFallback = (_props: RowFallbackProps = {}) =>
  null;
