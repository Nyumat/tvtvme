"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  useSearchAutocomplete,
  shouldKeepSearchFocusWithinContainer,
} from "@/hooks/use-search-autocomplete";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useClickOutside } from "@/hooks/use-click-outside";
import { useSearchKeyboardShortcuts } from "@/hooks/use-search-keyboard-shortcuts";
import { useSearchRecents } from "@/hooks/use-search-recents";
import { useSearchPreview } from "@/hooks/use-search-preview";
import { useAdblockGateAction } from "@/components/providers/adblock-gate-provider";
import { useSearchDialogStore } from "@/lib/stores/search-dialog-store";
import { useSearchPageQueryStore } from "@/lib/stores/search-page-query-store";
import {
  navigateReplaceWithTransition,
  navigateToHref,
} from "@/lib/view-transitions";
import { cn } from "@/lib/utils";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { motion } from "framer-motion";
import { ArrowRight, Search, X } from "lucide-react";
import { useRouter, usePathname } from "next/navigation";
import {
  forwardRef,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  getSearchResultHref,
  SearchAutocomplete,
  type SearchAutocompleteFooter,
  type SearchAutocompleteSelection,
} from "./search-autocomplete";
import { SearchDialogEmpty } from "./search-dialog-empty";
import { SearchPageHeroInput } from "./search-page-hero-input";
import SearchResults from "./search-results";

interface SearchComponentProps {
  onSearch?: (query: string) => void;
  /** Wrapper width/layout override. Defaults to `mx-auto w-full max-w-lg`. */
  className?: string;
  /** Scale of the input and controls. */
  size?: "default" | "large";
  /** Override the input's own classes (merged over the base styling). */
  inputClassName?: string;
  placeholder?: string;
}

interface SearchExperienceProps {
  initialQuery?: string;
  onSubmit?: (query: string) => void;
  onAfterNavigation?: () => void;
  inputClassName?: string;
  formClassName?: string;
  iconClassName?: string;
  placeholder?: string;
  autoFocus?: boolean;
  variant?: "page" | "dialog";
  onResultsVisibleChange?: (hasResults: boolean) => void;
}

/**
 * Legacy catalog search styling (people board, etc.). The /search page uses
 * {@link SearchPageHeroInput} instead, matching p-stream's rounded-[28px] bar.
 */
export const CATALOG_SEARCH_FORM_CLASSNAME = "relative w-full max-w-2xl";
export const CATALOG_SEARCH_INPUT_CLASSNAME =
  "h-14 w-full rounded-xl border border-white/10 bg-white/[0.04] py-3.5 pl-12 pr-12 text-base text-foreground shadow-none backdrop-blur-sm transition-all duration-200 placeholder:text-muted-foreground/70 hover:border-white/15 hover:bg-white/[0.06] focus-visible:border-white/15 focus-visible:bg-white/[0.06] focus-visible:ring-1 focus-visible:ring-white/10 focus-visible:ring-offset-0 [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden";

export const SEARCH_PAGE_FORM_CLASSNAME =
  "relative mx-auto w-full max-w-[600px]";
export const SEARCH_PAGE_INPUT_CLASSNAME = "";

export function SearchComponent({
  onSearch,
  className,
  size = "default",
  inputClassName,
  placeholder = "Search movies, TV shows, and anime...",
}: SearchComponentProps = {}) {
  const [query, setQuery] = useState("");
  const [isFocused, setIsFocused] = useState(false);
  const [isMounted, setIsMounted] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const pathname = usePathname();
  const setPageQuery = useSearchPageQueryStore((state) => state.setQuery);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  const handleSearch = useCallback(
    (searchQuery: string) => {
      const trimmedQuery = searchQuery.trim();
      if (trimmedQuery) {
        onSearch?.(trimmedQuery);
        setPageQuery(trimmedQuery);
        if (pathname !== "/search") {
          navigateToHref(router, "/search");
        }
      }
    },
    [onSearch, pathname, router, setPageQuery],
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    handleSearch(query);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      handleSearch(query);
    }
  };

  useSearchKeyboardShortcuts({
    inputRef,
    focusOnSlash: true,
    focusOnPrintable: true,
    onEscape: () => setIsFocused(false),
  });

  const isLarge = size === "large";

  return (
    <div
      className={cn(
        "relative w-full max-w-lg",
        isLarge ? "max-w-2xl" : undefined,
        className,
      )}
      suppressHydrationWarning
    >
      <form onSubmit={handleSubmit}>
        <div className="relative">
          <Search
            className={cn(
              "absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground z-10",
              isLarge ? "h-5 w-5 left-4" : "h-4 w-4",
            )}
          />
          <Input
            ref={inputRef}
            type="text"
            placeholder={placeholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => setIsFocused(true)}
            onBlur={() => {
              setIsFocused(false);
            }}
            onKeyDown={handleKeyDown}
            className={cn(
              "w-full rounded-xl border border-border/30 bg-background/60 shadow-sm backdrop-blur-md transition-all hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:border-border/30 dark:border-white/15 dark:bg-black/40 dark:hover:bg-white/15 dark:focus-visible:bg-white/15 placeholder:text-muted-foreground/60",
              isLarge
                ? "h-14 py-3.5 pl-12 pr-24 text-base"
                : "py-2.5 pl-10 pr-20",
              inputClassName,
            )}
          />
          <div className="absolute right-2 top-1/2 transform -translate-y-1/2 flex items-center gap-2">
            {isMounted && !query && !isFocused && (
              <kbd className="hidden sm:inline-block px-2 py-1 text-xs bg-muted/50 text-muted-foreground rounded border border-muted-foreground/20">
                /
              </kbd>
            )}
            <Button
              type="submit"
              size="sm"
              className={cn(
                "bg-primary text-primary-foreground hover:bg-primary/90",
                isLarge ? "h-9 px-4" : "h-8 px-3",
              )}
              disabled={!query.trim()}
            >
              <Search className={isLarge ? "h-4 w-4" : "h-3 w-3"} />
              <span className="ml-1 hidden sm:inline">Search</span>
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}

export function SearchPageClient() {
  return (
    <SearchExperience
      autoFocus
      formClassName={SEARCH_PAGE_FORM_CLASSNAME}
      inputClassName={SEARCH_PAGE_INPUT_CLASSNAME}
      placeholder="What do you want to watch?"
    />
  );
}

function SearchExperience({
  initialQuery = "",
  onSubmit,
  onAfterNavigation,
  inputClassName,
  formClassName,
  iconClassName,
  placeholder = "Search movies, TV, and anime...",
  autoFocus = false,
  variant = "page",
  onResultsVisibleChange,
}: SearchExperienceProps) {
  const isDialog = variant === "dialog";
  const pageQuery = useSearchPageQueryStore((state) => state.query);
  const setPageQuery = useSearchPageQueryStore((state) => state.setQuery);
  const [dialogQuery, setDialogQuery] = useState(initialQuery);
  const query = isDialog ? dialogQuery : pageQuery;
  const setQuery = isDialog ? setDialogQuery : setPageQuery;
  const [isClearRecentsDialogOpen, setIsClearRecentsDialogOpen] =
    useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const stickySentinelRef = useRef<HTMLDivElement>(null);
  const [isSearchSticky, setIsSearchSticky] = useState(false);
  const router = useRouter();
  const strippedQueryParam = useRef(false);
  const { recentSearches, saveRecentSearch, clearRecentSearches } =
    useSearchRecents(true);

  // Old links may still arrive as /search?q=. Apply that once, then drop it
  // so typing never writes the query back into the address bar.
  useLayoutEffect(() => {
    if (isDialog || strippedQueryParam.current) return;
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get("q")?.trim() ?? "";
    if (fromUrl) setPageQuery(fromUrl);
    if (!params.has("q")) return;
    strippedQueryParam.current = true;
    params.delete("q");
    const next = params.toString();
    navigateReplaceWithTransition(
      router,
      `${window.location.pathname}${next ? `?${next}` : ""}${window.location.hash}`,
      { skipTransition: true, scroll: false },
    );
  }, [isDialog, router, setPageQuery]);
  const debouncedQuery = useDebouncedValue(query, 300);
  const activeResultsQuery = debouncedQuery.trim();
  const showResults = activeResultsQuery.length >= 2;
  const showEmptyState = !showResults && query.trim().length === 0;
  // 1 character used to render nothing at all — neither the empty state nor
  // results — leaving a blank void under the input while typing.
  const showShortQueryHint = !showResults && query.trim().length === 1;
  const shortQueryHint = showShortQueryHint ? "Need 2 characters" : undefined;

  const handleSearch = useCallback(() => {
    if (query.trim()) {
      const trimmedQuery = query.trim();
      saveRecentSearch(trimmedQuery);
      onSubmit?.(trimmedQuery);
    }
  }, [query, onSubmit, saveRecentSearch]);

  const handleRecentSearch = useCallback(
    (recentSearch: string) => {
      setQuery(recentSearch);
      saveRecentSearch(recentSearch);
      onSubmit?.(recentSearch);
    },
    [onSubmit, saveRecentSearch],
  );

  useEffect(() => {
    onResultsVisibleChange?.(showResults);
  }, [onResultsVisibleChange, showResults]);

  useEffect(() => {
    if (autoFocus) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [autoFocus]);

  useSearchKeyboardShortcuts({
    inputRef,
    focusOnModK: true,
    focusOnSlash: !isDialog,
  });

  useEffect(() => {
    if (isDialog) return;
    const node = stickySentinelRef.current;
    if (!node) return;

    // Negative rootMargin throws in this browser and took down the whole page.
    const update = () => {
      setIsSearchSticky(node.getBoundingClientRect().top < 14);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [isDialog]);

  return (
    <div
      className={cn(
        "flex w-full flex-col",
        isDialog ? "h-full min-h-0 max-h-full overflow-hidden gap-3" : "gap-0",
      )}
    >
      {!isDialog ? (
        <div className="relative z-30 mx-auto mt-[18vh] w-full max-w-[600px] px-8 sm:px-0">
          <h1 className="sr-only">Search</h1>
          <div
            ref={stickySentinelRef}
            className="pointer-events-none absolute top-0 h-px w-full"
            aria-hidden
          />
          <form
            onSubmit={(event) => {
              event.preventDefault();
              handleSearch();
            }}
          >
            <div className="h-14">
              <div className="sticky top-[14px] z-30">
                <SearchPageHeroInput
                  ref={inputRef}
                  value={query}
                  placeholder={placeholder}
                  onValueChange={setQuery}
                  onClear={() => setQuery("")}
                  isSticky={isSearchSticky}
                  hint={shortQueryHint}
                />
              </div>
            </div>
          </form>
        </div>
      ) : null}
      {isDialog && (
        <div className="mx-auto flex w-full max-w-none shrink-0 items-center justify-between gap-4 px-1">
          {showResults ? (
            <p className="text-base text-muted-foreground">
              Results for{" "}
              <span className="text-lg font-semibold text-foreground">
                &quot;{activeResultsQuery}&quot;
              </span>
            </p>
          ) : (
            <DialogTitle className="text-2xl font-semibold tracking-tight text-white">
              Search
            </DialogTitle>
          )}
          <DialogClose className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-muted-foreground transition-colors hover:border-white/15 hover:bg-white/[0.08] hover:text-white focus:outline-hidden focus:ring-1 focus:ring-white/20">
            <X className="size-4" />
            <span className="sr-only">Close search</span>
          </DialogClose>
        </div>
      )}

      {isDialog ? (
        <form
          className="shrink-0"
          onSubmit={(event) => {
            event.preventDefault();
            handleSearch();
          }}
        >
          <div className="relative w-full">
            <Search
              className={cn(
                "pointer-events-none absolute top-1/2 z-10 size-4 -translate-y-1/2 text-muted-foreground left-3.5",
                iconClassName,
              )}
              aria-hidden
            />
            <Input
              ref={inputRef}
              type="search"
              placeholder={placeholder}
              value={query}
              autoComplete="off"
              aria-label={placeholder}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  handleSearch();
                }
              }}
              aria-describedby={
                shortQueryHint ? "search-short-query-hint" : undefined
              }
              className={cn(
                "h-12 w-full rounded-md border pl-10 text-base text-foreground transition-all duration-200 placeholder:text-muted-foreground/60 [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden",
                shortQueryHint ? "pr-40" : "pr-10",
                inputClassName,
              )}
            />
            {shortQueryHint ? (
              <span
                id="search-short-query-hint"
                data-testid="search-short-query-hint"
                role="status"
                className="pointer-events-none absolute right-10 top-1/2 max-w-[46%] -translate-y-1/2 truncate text-xs text-muted-foreground"
              >
                {shortQueryHint}
              </span>
            ) : null}
            {query ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setQuery("");
                  inputRef.current?.focus();
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground transition-colors hover:bg-white/8 hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            ) : null}
          </div>
        </form>
      ) : null}

      {showEmptyState && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className={cn(
            isDialog
              ? "min-h-0 w-full max-w-none flex-1 overflow-y-auto overscroll-contain"
              : "mx-auto mt-5 w-full max-w-[600px] shrink-0 px-8 sm:px-0",
          )}
        >
          <SearchDialogEmpty
            recentSearches={recentSearches}
            onSelectQuery={handleRecentSearch}
            variant={variant}
            onNavigate={onAfterNavigation}
            onClearRecents={
              recentSearches.length > 0
                ? () => setIsClearRecentsDialogOpen(true)
                : undefined
            }
          />
        </motion.div>
      )}

      <AlertDialog
        open={isClearRecentsDialogOpen}
        onOpenChange={setIsClearRecentsDialogOpen}
      >
        <AlertDialogContent className={cn(isDialog && "z-[60]")}>
          <AlertDialogHeader>
            <AlertDialogTitle>Clear recent searches?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes your recent searches from this device. You can&apos;t
              undo this action.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                clearRecentSearches();
              }}
            >
              Clear
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {showResults ? (
        <div
          className={cn(
            isDialog && "min-h-0 flex-1 overflow-y-auto overscroll-contain",
          )}
        >
          <SearchResults
            query={activeResultsQuery}
            hideTitle={isDialog}
            onNavigate={isDialog ? onAfterNavigation : undefined}
          />
        </div>
      ) : null}
    </div>
  );
}

function SearchDialogInner({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [hasVisibleResults, setHasVisibleResults] = useState(false);
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  const setSearchDialogOpen = useSearchDialogStore((state) => state.setIsOpen);

  const handleDialogOpenChange = useCallback(
    (next: boolean) => {
      setSearchDialogOpen(next);
      onOpenChange(next);
    },
    [onOpenChange, setSearchDialogOpen],
  );

  useEffect(() => {
    setSearchDialogOpen(open);
  }, [open, setSearchDialogOpen]);

  useEffect(() => {
    if (!open) {
      setHasVisibleResults(false);
    }
  }, [open]);

  useEffect(() => {
    if (pathnameRef.current === pathname) return;
    pathnameRef.current = pathname;
    onOpenChange(false);
  }, [pathname, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={handleDialogOpenChange}>
      <DialogPortal>
        <DialogOverlay className="bg-black/70 backdrop-blur-md data-[state=closed]:motion-safe:animate-peek-overlay-out data-[state=open]:motion-safe:animate-peek-overlay-in" />
        <DialogPrimitive.Content
          className={cn(
            "fixed left-1/2 top-[8vh] z-50 flex -translate-x-1/2 flex-col overflow-hidden rounded-lg border border-white/8 bg-[#09090b]/90 p-4 shadow-2xl shadow-black/50 outline-none backdrop-blur-xl will-change-transform sm:p-5",
            hasVisibleResults
              ? "w-[min(100%-1.5rem,68rem)] max-h-[min(88vh,940px)]"
              : "w-[min(100%-1.5rem,48rem)] max-h-[min(65vh,640px)]",
            "data-[state=closed]:motion-safe:animate-search-dialog-out data-[state=open]:motion-safe:animate-search-dialog-in",
          )}
        >
          <DialogDescription className="sr-only">
            Search movies and TV shows without leaving the current page.
          </DialogDescription>
          <SearchExperience
            autoFocus={open}
            variant="dialog"
            onResultsVisibleChange={setHasVisibleResults}
            onAfterNavigation={() => onOpenChange(false)}
            formClassName="w-full"
            iconClassName="left-3.5 size-4 text-muted-foreground"
            inputClassName="border-white/10 bg-white/[0.04] shadow-none backdrop-blur-sm placeholder:text-muted-foreground/70 focus-visible:border-white/15 focus-visible:bg-white/[0.06] focus-visible:ring-1 focus-visible:ring-white/10 focus-visible:ring-offset-0"
            placeholder="Search movies, TV, and anime..."
          />
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}

export function SearchDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Suspense fallback={null}>
      <SearchDialogInner open={open} onOpenChange={onOpenChange} />
    </Suspense>
  );
}

export interface NavbarSearchClientProps {
  className?: string;
  onAfterNavigation?: () => void;
  onOpenDialog?: () => void;
  mode?: "inline" | "trigger";
}

export const NavbarSearchClient = forwardRef<
  HTMLInputElement,
  NavbarSearchClientProps
>(({ className, onAfterNavigation, onOpenDialog, mode = "inline" }, ref) => {
  const [query, setQuery] = useState("");
  const [isFocused, setIsFocused] = useState(false);
  const [isMounted, setIsMounted] = useState(false);
  const innerRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const gateAction = useAdblockGateAction();

  const inputRef = (ref as React.RefObject<HTMLInputElement>) || innerRef;
  const pathname = usePathname();
  const setPageQuery = useSearchPageQueryStore((state) => state.setQuery);

  const { results, isLoading, error: previewError } = useSearchPreview(query);
  const showAutocomplete = isFocused && query.trim().length >= 2;

  const handleSearch = useCallback(() => {
    if (query.trim()) {
      gateAction(() => {
        onAfterNavigation?.();
        setPageQuery(query.trim());
        if (pathname !== "/search") {
          navigateToHref(router, "/search");
        }
      });
    }
  }, [gateAction, onAfterNavigation, pathname, query, router, setPageQuery]);

  const handleAutocompleteSelect = useCallback(
    (selection: SearchAutocompleteSelection) => {
      if (selection.type === "result") {
        onAfterNavigation?.();
        navigateToHref(router, getSearchResultHref(selection.value));
        return;
      }

      handleSearch();
    },
    [gateAction, handleSearch, onAfterNavigation, router],
  );

  const {
    selectedIndex,
    setSelectedIndex,
    handleKeyDown: handleAutocompleteKeyDown,
    handleOptionKeyDown,
    handleInputFocus,
    listboxId,
    comboboxInputProps,
  } = useSearchAutocomplete({
    query,
    results,
    isOpen: showAutocomplete,
    footer: "go-to-search",
    ariaLabel: "Search movies and TV shows",
    inputRef,
    onSelect: handleAutocompleteSelect,
    onClose: () => setIsFocused(false),
    onBlurInput: () => inputRef.current?.blur(),
  });

  useEffect(() => {
    setIsMounted(true);
  }, []);

  useClickOutside(containerRef, showAutocomplete, () => setIsFocused(false));

  useSearchKeyboardShortcuts({
    inputRef,
    focusOnModK: true,
  });

  if (mode === "trigger") {
    return (
      <button
        type="button"
        onClick={() => {
          onAfterNavigation?.();
          onOpenDialog?.();
        }}
        className={cn(
          "flex h-11 w-full items-center gap-3 rounded-md border border-border/30 bg-background/60 px-4 text-left text-sm text-muted-foreground shadow-sm backdrop-blur-md transition-colors hover:bg-muted/60 dark:border-white/15 dark:bg-black/40 dark:hover:bg-white/15",
          className,
        )}
        aria-label="Open search"
      >
        <Search className="size-4 shrink-0" aria-hidden />
        <span className="flex-1 truncate">Search movies, TV, people...</span>
        <kbd className="hidden rounded border border-border/30 bg-muted/20 px-1.5 py-0.5 text-[10px] sm:inline-block">
          ⌘K
        </kbd>
      </button>
    );
  }

  return (
    <div
      className={cn("max-w-xl grow mx-auto md:max-w-2xl", className)}
      suppressHydrationWarning
    >
      <div ref={containerRef} className="relative">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4 z-10" />
          <Input
            ref={inputRef}
            type="search"
            placeholder="Search..."
            autoComplete="off"
            suppressHydrationWarning
            {...comboboxInputProps}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => {
              setIsFocused(true);
              handleInputFocus();
            }}
            onBlur={(event) => {
              if (
                shouldKeepSearchFocusWithinContainer(
                  event,
                  containerRef.current,
                )
              ) {
                return;
              }
              setIsFocused(false);
            }}
            onKeyDown={(e) => {
              if (handleAutocompleteKeyDown(e)) {
                return;
              }

              if (e.key === "Enter") {
                e.preventDefault();
                handleSearch();
              }
            }}
            className="pl-8 pr-20 py-2 text-sm w-full rounded-full border border-border/30 bg-background/60 shadow-sm backdrop-blur-md transition-all hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:border-border/30 focus-visible:ring-0 focus-visible:ring-offset-0 dark:border-white/15 dark:bg-black/40 dark:hover:bg-white/15 dark:focus-visible:bg-white/15 placeholder:text-muted-foreground/55"
          />
          <div className="absolute right-3 top-1/2 transform -translate-y-1/2 flex items-center gap-2">
            {isMounted && !query && !isFocused && (
              <kbd className="hidden lg:inline-block px-1.5 py-0.5 text-xs text-muted-foreground/80 rounded border border-border/30 bg-muted/20">
                ⌘ K
              </kbd>
            )}
            {query && (
              <button
                type="button"
                aria-label="Search"
                onClick={handleSearch}
                className="p-1 rounded-full bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
                disabled={!query.trim()}
              >
                <ArrowRight className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
        {showAutocomplete && (
          <SearchAutocomplete
            query={query}
            results={results}
            isLoading={isLoading}
            error={previewError}
            selectedIndex={selectedIndex}
            footer="go-to-search"
            listboxId={listboxId}
            onOptionFocus={setSelectedIndex}
            onOptionKeyDown={handleOptionKeyDown}
            onSelectResult={(result) =>
              handleAutocompleteSelect({ type: "result", value: result })
            }
            onFooterAction={handleSearch}
            onPrefetchResult={(href) => router.prefetch(href)}
          />
        )}
      </div>
    </div>
  );
});

NavbarSearchClient.displayName = "NavbarSearchClient";
