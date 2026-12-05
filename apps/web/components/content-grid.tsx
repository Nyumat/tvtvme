"use client";

import { CatalogGridTileSkeleton } from "@/components/catalog/catalog-card-skeletons";
import { WindowedContentGrid } from "@/components/content/windowed-content-grid";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { Grid2X2, List } from "lucide-react";
import React, { useEffect, useState } from "react";

const GridSkeleton = (_props: { count?: number }) => null;
const ListSkeleton = (_props: { count?: number }) => null;

export interface ContentItem {
  id: string | number;
  [key: string]: unknown;
}

function getContentItemKey(item: ContentItem, index: number) {
  const mediaType =
    typeof item.media_type === "string"
      ? item.media_type
      : typeof item.title === "string"
        ? "movie"
        : typeof item.name === "string"
          ? "tv"
          : "content";
  return `${mediaType}-${String(item.id)}-${index}`;
}

export type ViewMode = "grid" | "list";

export interface BaseContentGridProps {
  items: ContentItem[];
  renderCard: (item: ContentItem, viewMode: ViewMode) => React.ReactNode;
  defaultViewMode?: ViewMode;
  gridColumns?: "auto" | 1 | 2 | 3 | 4 | 5 | 6;
  className?: string;
  onViewModeChange?: (mode: ViewMode) => void;
  showItemsCount?: boolean;
  showViewModeControls?: boolean;
  hideViewModeControlsOnMobile?: boolean;
  showDock?: boolean;
  dockPosition?: "bottom-right" | "bottom-left" | "top-right" | "top-left";
  itemsPerRow?: number;
  gridMinItemWidth?: string;
  /** Extra skeleton tiles appended inside the grid (infinite scroll). */
  trailingGridSkeletonCount?: number;
  layoutKey?: string;
}

export function BaseContentGrid({
  items,
  renderCard,
  defaultViewMode = "grid",
  gridColumns = "auto",
  className,
  onViewModeChange,
  showItemsCount = false,
  showViewModeControls = true,
  hideViewModeControlsOnMobile = false,
  showDock = false,
  gridMinItemWidth,
  trailingGridSkeletonCount = 0,
  layoutKey = "",
}: BaseContentGridProps) {
  const [viewMode, setViewMode] = useState<ViewMode>(defaultViewMode);
  const [isLoading, setIsLoading] = useState(() => items.length === 0);

  useEffect(() => {
    setViewMode(defaultViewMode);
    if (items.length === 0) {
      const timer = setTimeout(() => {
        setIsLoading(false);
      }, 100);
      return () => clearTimeout(timer);
    }
    setIsLoading(false);
  }, [defaultViewMode, items.length]);

  const itemsToDisplay = items;

  const handleViewModeChange = (mode: ViewMode) => {
    setViewMode(mode);
    onViewModeChange?.(mode);
  };

  const getGridClasses = () => {
    if (viewMode !== "grid") return "";

    if (gridMinItemWidth) {
      return "grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(var(--grid-min-item-width),1fr))]";
    }

    if (gridColumns === "auto") {
      return "grid-list";
    }

    const gridClasses = {
      1: "grid grid-cols-1 gap-4",
      2: "grid grid-cols-2 gap-4",
      3: "grid grid-cols-2 gap-4 md:grid-cols-3",
      4: "grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4",
      5: "grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5",
      6: "grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6",
    } as const;

    return gridClasses[gridColumns];
  };

  const getItemClasses = () => {
    if (viewMode !== "grid") return "";

    return "min-w-0";
  };

  const getListClasses = () => {
    if (viewMode !== "list") return "";
    return "grid grid-cols-1 gap-4";
  };

  if (isLoading) {
    return (
      <div className={cn("w-full space-y-4", className)}>
        {(showItemsCount || (showViewModeControls && !showDock)) && (
          <div
            className={cn(
              "items-center justify-between",
              showItemsCount || !hideViewModeControlsOnMobile
                ? "flex"
                : "hidden md:flex",
            )}
          >
            {showItemsCount && <Skeleton className="h-8 w-32" />}
            {showViewModeControls && !showDock && (
              <div className="flex border rounded-lg p-1 gap-1">
                <Skeleton className="h-8 w-8" />
                <Skeleton className="h-8 w-8" />
              </div>
            )}
          </div>
        )}
        {viewMode === "grid" ? (
          <GridSkeleton count={Math.min(itemsToDisplay.length || 8, 8)} />
        ) : (
          <ListSkeleton count={Math.min(itemsToDisplay.length || 8, 8)} />
        )}
      </div>
    );
  }

  return (
    <div className={cn("w-full space-y-4", className)}>
      {(showItemsCount || (showViewModeControls && !showDock)) && (
        <div
          className={cn(
            "items-center justify-between",
            showItemsCount || !hideViewModeControlsOnMobile
              ? "flex"
              : "hidden md:flex",
          )}
        >
          {showItemsCount && (
            <h2 className="text-2xl font-bold">
              {itemsToDisplay.length}{" "}
              {itemsToDisplay.length === 1 ? "item" : "items"}
            </h2>
          )}

          {showViewModeControls && !showDock && (
            <div
              className={cn(
                "gap-1 rounded-lg border p-1",
                hideViewModeControlsOnMobile ? "hidden md:flex" : "flex",
              )}
            >
              <Button
                variant={viewMode === "grid" ? "default" : "ghost"}
                size="sm"
                onClick={() => handleViewModeChange("grid")}
                className="px-3"
                aria-label="Grid view"
                aria-pressed={viewMode === "grid"}
              >
                <Grid2X2 className="h-4 w-4" />
              </Button>
              <Button
                variant={viewMode === "list" ? "default" : "ghost"}
                size="sm"
                onClick={() => handleViewModeChange("list")}
                className="px-3"
                aria-label="List view"
                aria-pressed={viewMode === "list"}
              >
                <List className="h-4 w-4" />
              </Button>
            </div>
          )}
        </div>
      )}

      <WindowedContentGrid
        count={
          itemsToDisplay.length +
          (viewMode === "grid" ? trailingGridSkeletonCount : 0)
        }
        accessibleCount={itemsToDisplay.length}
        layoutKey={`${layoutKey}-${viewMode}-${gridColumns}-${gridMinItemWidth ?? ""}`}
        style={
          gridMinItemWidth
            ? ({
                "--grid-min-item-width": gridMinItemWidth,
              } as React.CSSProperties)
            : undefined
        }
        className={cn(
          viewMode === "grid" ? getGridClasses() : getListClasses(),
        )}
        itemClassName={getItemClasses()}
        getItemKey={(index) => {
          const item = itemsToDisplay[index];
          return item
            ? getContentItemKey(item, index)
            : `grid-skeleton-${index}`;
        }}
        renderItem={(index) => {
          const item = itemsToDisplay[index];
          return item ? (
            renderCard(item, viewMode)
          ) : (
            <CatalogGridTileSkeleton />
          );
        }}
      />

      {itemsToDisplay.length === 0 && (
        <div className="text-center py-12">
          <div className="text-muted-foreground">No items to display.</div>
        </div>
      )}
    </div>
  );
}
