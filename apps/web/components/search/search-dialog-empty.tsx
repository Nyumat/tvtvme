"use client";

import { CatalogHubRowToolbar } from "@/components/catalog/catalog-hub-row";
import { useSearchPrompts } from "@/hooks/use-search-prompts";
import { getStableCardKey } from "@/lib/cards/selectors";
import { cn } from "@/lib/utils";
import Link from "next/link";
import { SearchResultRow } from "./search-result-row";
import { SearchResultsSkeleton } from "./search-results-skeleton";
import { useSearchCardStyle } from "./use-search-card-style";
import styles from "./search-gallery.module.css";

type SearchDialogEmptyProps = {
  recentSearches: string[];
  onSelectQuery: (query: string) => void;
  onClearRecents?: () => void;
  /** Page shows recents only. The dialog also shows a short trending row. */
  variant?: "page" | "dialog";
  /** Fired when a card or browse link is followed (lets the dialog close). */
  onNavigate?: () => void;
  className?: string;
};

const DIALOG_RECENT_LIMIT = 3;

export function SearchDialogEmpty({
  recentSearches,
  onSelectQuery,
  onClearRecents,
  variant = "dialog",
  onNavigate,
  className,
}: SearchDialogEmptyProps) {
  const isPage = variant === "page";
  const cardStyle = useSearchCardStyle();
  const { trending, isLoading: trendingLoading } = useSearchPrompts();

  const visibleRecents = isPage
    ? recentSearches
    : recentSearches.slice(0, DIALOG_RECENT_LIMIT);
  const visibleTrending = trending.slice(0, isPage ? 12 : 6);

  const hasRecents = visibleRecents.length > 0;
  const hasTrending = !isPage && visibleTrending.length > 0;
  const showTrending = !isPage && (hasTrending || trendingLoading);

  if (isPage && !hasRecents) return null;

  // Never render a blank void under the dialog input (the old behaviour when a
  // first-time visitor had no recents): fall back to a plain hint.
  if (!hasRecents && !showTrending) {
    return (
      <p
        className={cn("px-0.5 text-sm text-muted-foreground", className)}
        data-testid="search-dialog-empty"
      >
        Start typing to search movies, TV shows, anime, and people.
      </p>
    );
  }

  return (
    <div
      className={cn(isPage ? "space-y-12" : "space-y-8", className)}
      data-testid="search-dialog-empty"
    >
      {hasRecents ? (
        <section aria-label="Recent searches">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h2 className="text-sm font-medium tracking-tight text-foreground">
              Recent searches
            </h2>
            {onClearRecents ? (
              <button
                type="button"
                onClick={onClearRecents}
                className="rounded-md text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-[#e820e0]/85"
              >
                Clear
              </button>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {visibleRecents.map((recentSearch) => (
              <button
                key={recentSearch}
                type="button"
                onClick={() => onSelectQuery(recentSearch)}
                className="inline-flex max-w-full items-center rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-sm text-foreground backdrop-blur-md transition-colors hover:border-[#e820e0]/70 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-[#e820e0]/85"
              >
                <span className="truncate">{recentSearch}</span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {showTrending ? (
        <section aria-label="Trending today">
          <CatalogHubRowToolbar
            title="Trending today"
            trailing={
              <Link
                href="/trending"
                onClick={onNavigate}
                className="shrink-0 text-sm text-white/60 transition-colors hover:text-white"
              >
                See all
              </Link>
            }
          />
          {hasTrending ? (
            <div
              className={styles.gallery}
              data-card-style={cardStyle}
              aria-label="Trending titles"
            >
              {visibleTrending.map((item) => (
                <SearchResultRow
                  key={getStableCardKey(item)}
                  item={item}
                  testIdPrefix="search-trending-card"
                  onNavigate={onNavigate}
                />
              ))}
            </div>
          ) : (
            <SearchResultsSkeleton count={isPage ? 12 : 6} variant="card" />
          )}
        </section>
      ) : null}
    </div>
  );
}
