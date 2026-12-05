"use client";

import {
  CATALOG_SEARCH_FORM_CLASSNAME,
  CATALOG_SEARCH_INPUT_CLASSNAME,
} from "@/components/search/search";
import { SearchDialogPeople } from "@/components/search/search-dialog-people";
import styles from "@/components/search/search-gallery.module.css";
import { SearchPeopleBoard } from "@/components/search/search-people-board";
import { ListPagination } from "@/components/shared/list-pagination";
import { Input } from "@/components/ui/input";
import type { PersonSearchResult } from "@/hooks/use-people-search";
import { useSearchKeyboardShortcuts } from "@/hooks/use-search-keyboard-shortcuts";
import { cn } from "@/lib/utils";
import { Search, X } from "lucide-react";
import { useRef, useState } from "react";

export function PeopleCatalogBoard({
  people,
  currentPage = 1,
  totalPages = 1,
}: {
  people: PersonSearchResult[];
  currentPage?: number;
  totalPages?: number;
}) {
  const [query, setQuery] = useState("");
  const [isFocused, setIsFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const trimmedQuery = query.trim();
  const isSearching = trimmedQuery.length > 0;

  useSearchKeyboardShortcuts({
    inputRef,
    focusOnSlash: true,
    focusOnModK: false,
    onEscape: () => setIsFocused(false),
  });

  return (
    <div className="space-y-8 md:space-y-10">
      <form
        role="search"
        aria-label="Search people"
        className={CATALOG_SEARCH_FORM_CLASSNAME}
        onSubmit={(event) => {
          event.preventDefault();
        }}
      >
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-4 top-1/2 z-10 size-5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            ref={inputRef}
            type="search"
            value={query}
            placeholder="Search actors, directors, and creators..."
            aria-label="Search people"
            autoComplete="off"
            data-testid="people-catalog-search-input"
            onChange={(event) => setQuery(event.target.value)}
            onFocus={() => setIsFocused(true)}
            onBlur={() => setIsFocused(false)}
            className={cn(CATALOG_SEARCH_INPUT_CLASSNAME)}
          />
          <div className="absolute right-3 top-1/2 flex -translate-y-1/2 items-center gap-2">
            {query ? (
              <button
                type="button"
                aria-label="Clear people search"
                data-testid="people-catalog-search-clear"
                onClick={() => {
                  setQuery("");
                  inputRef.current?.focus();
                }}
                className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-white/8 hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            ) : !isFocused ? (
              <kbd className="hidden rounded border border-white/15 bg-white/[0.04] px-2 py-1 text-xs text-muted-foreground sm:inline-block">
                /
              </kbd>
            ) : null}
          </div>
        </div>
      </form>

      {isSearching ? (
        <SearchDialogPeople
          query={trimmedQuery}
          variant="cards"
          selectionMode="navigate"
        />
      ) : (
        <>
          <div
            className={styles.personBoard}
            data-testid="people-catalog-board"
          >
            <SearchPeopleBoard
              people={people}
              query=""
              hasMore={false}
              isLoading={false}
            />
          </div>

          <ListPagination currentPage={currentPage} totalPages={totalPages} />
        </>
      )}
    </div>
  );
}
