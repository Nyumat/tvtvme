"use client";

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useSearchResults } from "@/hooks/useSearchResults";
import { getStableCardKey } from "@/lib/cards/selectors";
import type { CanonicalMediaCard } from "@/lib/domain/typings";
import { cn } from "@/lib/utils";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useInView } from "react-intersection-observer";
import { SearchDialogResultsLayout } from "./search-dialog-layout";
import { SearchGenreChips } from "./search-genre-chips";
import { SearchResultsSkeleton } from "./search-results-skeleton";
import { SearchTypeTabs, type SearchContentFilter } from "./search-type-tabs";

const isValidMediaItem = (item: {
  poster_path?: string | null;
  backdrop_path?: string | null;
}): boolean => {
  return Boolean(item.poster_path || item.backdrop_path);
};

const filterItemsByGenre = (
  items: CanonicalMediaCard[],
  selectedGenreIds: string[],
) => {
  if (selectedGenreIds.length === 0) return items;
  return items.filter((item) =>
    item.genre_ids?.some((genreId) =>
      selectedGenreIds.includes(genreId.toString()),
    ),
  );
};

const filterItemsByMediaType = (
  items: CanonicalMediaCard[],
  contentFilter: SearchContentFilter,
) => {
  if (contentFilter === "all" || contentFilter === "person") return items;
  return items.filter((item) => item.media_type === contentFilter);
};

export default function SearchResults({
  query,
  hideTitle = false,
  onNavigate,
}: {
  query: string;
  hideTitle?: boolean;
  onNavigate?: () => void;
}) {
  const [contentFilter, setContentFilter] =
    useState<SearchContentFilter>("all");

  const {
    items,
    currentPage,
    totalPages,
    totalResults,
    isLoading,
    isFetching,
    error,
    selectedGenreIds,
    allGenres,
    genresLoading,
    genreOptions,
    setCurrentPage,
    setSelectedGenreIds,
  } = useSearchResults(query);

  const [accumulatedItems, setAccumulatedItems] = useState<
    CanonicalMediaCard[]
  >([]);

  const { ref: loadMoreRef, inView: loadMoreInView } = useInView({
    threshold: 0,
    rootMargin: "160px",
  });

  useEffect(() => {
    setContentFilter("all");
  }, [query]);

  useEffect(() => {
    // A query edit fetches with no rows for a frame. Wiping here swaps the
    // grid for the card skeleton, which then slides in.
    if (currentPage === 1 && items.length === 0 && (isLoading || isFetching)) {
      return;
    }

    if (currentPage === 1) {
      setAccumulatedItems(items);
      return;
    }

    setAccumulatedItems((previousItems) => {
      const existingKeys = new Set(previousItems.map(getStableCardKey));
      const nextItems = items.filter(
        (item) => !existingKeys.has(getStableCardKey(item)),
      );
      return [...previousItems, ...nextItems];
    });
  }, [items, currentPage, isLoading, isFetching]);

  const filteredItems = useMemo(() => {
    const genreFiltered = filterItemsByGenre(
      accumulatedItems,
      selectedGenreIds,
    );
    return filterItemsByMediaType(genreFiltered, contentFilter);
  }, [accumulatedItems, selectedGenreIds, contentFilter]);

  const validMediaItems = filteredItems.filter(isValidMediaItem);

  const loadMoreResults = useCallback(() => {
    if (isFetching || currentPage >= totalPages) return;
    setCurrentPage(currentPage + 1);
  }, [currentPage, isFetching, setCurrentPage, totalPages]);

  useEffect(() => {
    if (loadMoreInView && !isFetching && currentPage < totalPages) {
      loadMoreResults();
    }
  }, [currentPage, isFetching, loadMoreInView, loadMoreResults, totalPages]);

  const hasGenreSelection = selectedGenreIds.length > 0;
  const genreFilterPanel =
    !genresLoading && genreOptions.length > 0 && contentFilter !== "person" ? (
      <Popover modal={false}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(
              "group inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium backdrop-blur-sm transition-all duration-150",
              "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/20",
              hasGenreSelection
                ? "border-primary/40 bg-primary/15 text-foreground hover:border-primary/55 hover:bg-primary/20"
                : "border-white/10 bg-white/[0.04] text-muted-foreground hover:border-white/15 hover:bg-white/[0.07] hover:text-foreground data-[state=open]:border-white/15 data-[state=open]:bg-white/[0.08] data-[state=open]:text-foreground",
            )}
          >
            <SlidersHorizontal
              className="size-3.5 shrink-0 opacity-75 transition-opacity group-hover:opacity-100"
              aria-hidden
            />
            <span>Genres</span>
            {hasGenreSelection ? (
              <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary/25 px-1 text-[10px] font-semibold tabular-nums text-primary-foreground">
                {selectedGenreIds.length}
              </span>
            ) : null}
            <ChevronDown
              className="size-3 shrink-0 opacity-60 transition-transform duration-150 group-data-[state=open]:rotate-180"
              aria-hidden
            />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          sideOffset={8}
          collisionPadding={12}
          className={cn(
            "z-[60] w-[min(85vw,420px)] max-h-[min(60vh,420px)] overflow-y-auto",
            "rounded-xl border border-white/12 bg-[#09090b]/95 p-4 text-foreground shadow-2xl shadow-black/50 backdrop-blur-xl",
          )}
        >
          <div className="mb-3 flex items-center justify-between gap-3">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Filter by genre
            </span>
            {hasGenreSelection ? (
              <button
                type="button"
                onClick={() => setSelectedGenreIds([])}
                className="rounded-md px-2 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-white/8 hover:text-foreground"
              >
                Clear
              </button>
            ) : null}
          </div>
          <SearchGenreChips
            options={genreOptions}
            selectedIds={selectedGenreIds}
            onChange={setSelectedGenreIds}
            layout="wrap"
            showHeader={false}
          />
        </PopoverContent>
      </Popover>
    ) : null;

  const showMediaResults =
    contentFilter === "all" ||
    contentFilter === "movie" ||
    contentFilter === "tv";
  const showPeopleResults =
    contentFilter === "all" || contentFilter === "person";
  const showInitialSkeleton =
    isLoading &&
    items.length === 0 &&
    accumulatedItems.length === 0 &&
    Boolean(query?.trim());

  const resultsHeader = (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      {!hideTitle ? (
        <h2
          className="text-base font-medium text-primary-foreground md:text-lg"
          data-testid="search-results-title"
        >
          Matching &quot;{query}&quot;
          {totalResults > 0 ? (
            <span className="ml-2 text-sm font-normal tabular-nums text-muted-foreground">
              {totalResults.toLocaleString()}{" "}
              {totalResults === 1 ? "result" : "results"}
            </span>
          ) : null}
        </h2>
      ) : null}
      <div className="relative z-20 flex flex-wrap items-center gap-3 overflow-visible">
        <SearchTypeTabs value={contentFilter} onChange={setContentFilter} />
        {genreFilterPanel}
      </div>
    </div>
  );

  if (showInitialSkeleton) {
    return (
      <div
        className="flex min-h-0 w-full flex-1 flex-col gap-3"
        data-testid="search-results-loading"
      >
        {resultsHeader}
        <SearchResultsSkeleton count={12} variant="card" />
      </div>
    );
  }

  if (error) {
    return (
      <div
        className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-8 text-left text-destructive"
        data-testid="search-results-error"
      >
        <p className="text-sm font-medium">Search failed</p>
        <p className="mt-1 text-xs opacity-90">{error}</p>
      </div>
    );
  }

  if (!query || !query.trim()) {
    return (
      <div
        className="py-10 text-left text-muted-foreground"
        data-testid="search-results-empty-query"
      >
        Please enter a search query.
      </div>
    );
  }

  if (
    items.length === 0 &&
    !isLoading &&
    !isFetching &&
    accumulatedItems.length === 0 &&
    contentFilter !== "person"
  ) {
    return (
      <div
        className="w-full py-14 text-center"
        data-testid="search-results-no-results"
      >
        <p className="text-lg font-medium text-foreground">
          No results for &quot;{query.trim()}&quot;
        </p>
        <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
          Check the spelling, or try a shorter or more general term.
        </p>
        <p className="mt-5 flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm">
          <Link
            href="/trending"
            onClick={onNavigate}
            className="text-white/75 underline decoration-white/30 underline-offset-4 transition-colors hover:text-white hover:decoration-white"
          >
            Browse trending
          </Link>
          <Link
            href="/movies"
            onClick={onNavigate}
            className="text-white/75 underline decoration-white/30 underline-offset-4 transition-colors hover:text-white hover:decoration-white"
          >
            Browse movies
          </Link>
          <Link
            href="/anime"
            onClick={onNavigate}
            className="text-white/75 underline decoration-white/30 underline-offset-4 transition-colors hover:text-white hover:decoration-white"
          >
            Browse anime
          </Link>
        </p>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col gap-3">
      {resultsHeader}

      <SearchDialogResultsLayout
        query={query}
        contentFilter={contentFilter}
        validMediaItems={validMediaItems}
        allGenres={allGenres}
        showMediaResults={showMediaResults}
        showPeopleResults={showPeopleResults}
        isFetching={isFetching}
        currentPage={currentPage}
        totalPages={totalPages}
        loadMoreRef={loadMoreRef}
        onNavigate={onNavigate}
        onClearFilters={
          hasGenreSelection || contentFilter !== "all"
            ? () => {
                setSelectedGenreIds([]);
                setContentFilter("all");
              }
            : undefined
        }
      />
    </div>
  );
}
