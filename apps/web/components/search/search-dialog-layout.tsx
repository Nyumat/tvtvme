"use client";

import { getStableCardKey } from "@/lib/cards/selectors";
import type { CanonicalMediaCard } from "@/lib/domain/typings";
import type { PersonSearchResult } from "@/hooks/use-people-search";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { useEffect, useMemo, useRef, useState } from "react";
import { SearchDialogPeople } from "./search-dialog-people";
import { SearchMetadataPreview } from "./search-metadata-preview";
import { SearchResultRow } from "./search-result-row";
import type { SearchContentFilter } from "./search-type-tabs";
import { useSearchCardStyle } from "./use-search-card-style";
import styles from "./search-gallery.module.css";

type SearchDialogResultsLayoutProps = {
  query: string;
  contentFilter: SearchContentFilter;
  validMediaItems: CanonicalMediaCard[];
  allGenres: Record<number, string>;
  showMediaResults: boolean;
  showPeopleResults: boolean;
  isFetching: boolean;
  currentPage: number;
  totalPages: number;
  loadMoreRef: (node?: Element | null) => void;
  onNavigate?: () => void;
  onClearFilters?: () => void;
};

export function SearchDialogResultsLayout({
  query,
  contentFilter,
  validMediaItems,
  allGenres,
  showMediaResults,
  showPeopleResults,
  isFetching,
  currentPage,
  totalPages,
  loadMoreRef,
  onNavigate,
  onClearFilters,
}: SearchDialogResultsLayoutProps) {
  const cardStyle = useSearchCardStyle();
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const previewTrigger = useRef<HTMLElement | null>(null);
  const [person, setPerson] = useState<PersonSearchResult | null>(null);
  const items = useMemo(
    () =>
      validMediaItems.map((item) => ({
        ...item,
        genres:
          item.genres ??
          item.genre_ids?.flatMap((id) =>
            allGenres[id] ? [{ id, name: allGenres[id] }] : [],
          ),
      })),
    [validMediaItems, allGenres],
  );
  const close = () => setIsPreviewOpen(false);
  useEffect(() => {
    setIsPreviewOpen(false);
    setPerson(null);
  }, [query, contentFilter]);

  return (
    <div className="flex min-h-0 flex-col gap-6">
      {showMediaResults ? (
        <>
          <div
            className={styles.gallery}
            data-card-style={cardStyle}
            data-testid="search-results-list"
            aria-label="Search results"
          >
            {items.map((item) => (
              <SearchResultRow
                key={getStableCardKey(item)}
                item={item}
                query={query}
                testIdPrefix="search-result-card"
                showMediaType={contentFilter === "all"}
                onNavigate={onNavigate}
              />
            ))}
          </div>
          {items.length === 0 ? (
            <p className="py-6 text-left text-sm text-muted-foreground">
              No titles match your filters.
              {onClearFilters ? (
                <>
                  {" "}
                  <button
                    type="button"
                    onClick={onClearFilters}
                    className="text-white/80 underline decoration-white/30 underline-offset-4 transition-colors hover:text-white hover:decoration-white"
                  >
                    Clear filters
                  </button>
                </>
              ) : null}
            </p>
          ) : null}
          {currentPage < totalPages ? (
            <div data-testid="search-load-more">
              <div ref={loadMoreRef} className="h-1" aria-hidden />
              {isFetching ? (
                <p className="text-left text-sm text-muted-foreground">
                  Loading more...
                </p>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
      {showPeopleResults ? (
        <SearchDialogPeople
          query={query}
          onNavigate={onNavigate}
          variant={contentFilter === "person" ? "cards" : "horizontal"}
          selectionMode={contentFilter === "person" ? "navigate" : "select"}
          selectedPersonId={person?.id ?? null}
          onSelectPerson={
            contentFilter === "person"
              ? undefined
              : (value) => {
                  previewTrigger.current =
                    document.activeElement instanceof HTMLElement
                      ? document.activeElement
                      : null;
                  setIsPreviewOpen(true);
                  setPerson(value);
                }
          }
        />
      ) : null}
      {contentFilter === "person" ? null : (
        <Dialog
          open={isPreviewOpen && Boolean(person)}
          onOpenChange={(open) => {
            if (!open) close();
          }}
        >
          <DialogContent
            className={styles.preview}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (previewTrigger.current?.isConnected)
                previewTrigger.current.focus({ preventScroll: true });
            }}
          >
            <DialogTitle className="sr-only">
              {person?.name ?? "Person preview"}
            </DialogTitle>
            <DialogDescription className="sr-only">
              Preview person details and open their filmography.
            </DialogDescription>
            <SearchMetadataPreview
              person={person}
              query={query}
              onNavigate={() => {
                close();
                onNavigate?.();
              }}
            />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
