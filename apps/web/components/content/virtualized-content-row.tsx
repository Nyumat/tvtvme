"use client";

import { CatalogGridTileSkeleton } from "@/components/catalog/catalog-card-skeletons";
import { getHref } from "@/lib/cards/selectors";
import {
  filterCatalogCardArt,
  useCatalogCardStyle,
} from "@/lib/catalog-card-presentation";
import { cn } from "@/lib/utils";
import { type MediaItem } from "@/lib/domain/typings";
import { useEffect, useMemo, useRef, useState } from "react";
import { ContentCard } from "./content-card";
import { WindowedContentGrid } from "./windowed-content-grid";
import { ContentRowHeader } from "./content-row-header";

export interface VirtualizedContentRowProps {
  title: string;
  items: MediaItem[];
  href: string;
  onLoadMore?: () => Promise<MediaItem[]>;
  hasMoreItems?: boolean;
  bleed?: boolean;
}

export function VirtualizedContentRow({
  title,
  items: initialItems,
  href,
  onLoadMore,
  hasMoreItems = false,
  bleed = false,
}: VirtualizedContentRowProps) {
  const catalogCardStyle = useCatalogCardStyle();
  const [items, setItems] = useState<MediaItem[]>(initialItems);
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  const initialItemsRef = useRef(initialItems);
  useEffect(() => {
    if (initialItemsRef.current === initialItems) return;
    const previous = initialItemsRef.current;
    initialItemsRef.current = initialItems;
    if (
      previous.length === initialItems.length &&
      previous.every(
        (item, index) =>
          item.id === initialItems[index]?.id &&
          item.media_type === initialItems[index]?.media_type,
      )
    )
      return;
    setItems(initialItems);
  }, [initialItems]);
  const visibleItems = useMemo(
    () => filterCatalogCardArt(items, catalogCardStyle),
    [items, catalogCardStyle],
  );

  return (
    <section className={cn(bleed && "index-bleed")}>
      <ContentRowHeader bleed={bleed} title={title} href={href} />

      <div className="relative">
        <WindowedContentGrid
          className={cn("grid-list", bleed && "index-rail-padding")}
          layoutKey={catalogCardStyle}
          count={visibleItems.length + (isLoadingMore ? 8 : 0)}
          accessibleCount={visibleItems.length}
          getItemKey={(index) => {
            const item = visibleItems[index];
            return item
              ? `${item.media_type ?? "media"}-${item.id}-${index}`
              : `loading-${index}`;
          }}
          renderItem={(index) => {
            const item = visibleItems[index];
            return item ? (
              <ContentCard
                item={item}
                isMobile={false}
                rating={item.content_rating || undefined}
                href={getHref(item)}
              />
            ) : (
              <CatalogGridTileSkeleton style={catalogCardStyle} />
            );
          }}
        />

        {hasMoreItems && (
          <div className="flex justify-center mt-8">
            {!isLoadingMore ? (
              <button
                onClick={async () => {
                  if (!onLoadMore || isLoadingMore) return;
                  setIsLoadingMore(true);
                  try {
                    const more = await onLoadMore();
                    const withArt = filterCatalogCardArt(
                      more ?? [],
                      catalogCardStyle,
                    );
                    if (withArt.length > 0) {
                      setItems((prev) => [...prev, ...withArt]);
                    }
                  } catch (error) {
                    console.error("Error loading more items:", error);
                  } finally {
                    setIsLoadingMore(false);
                  }
                }}
                className="px-5 py-2.5 bg-primary/10 hover:bg-primary/20 text-primary font-medium rounded-lg ring-1 ring-primary/30 hover:ring-primary/50 shadow-lg shadow-primary/5 text-sm transition-all duration-200"
              >
                Load More
              </button>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}

export default VirtualizedContentRow;
