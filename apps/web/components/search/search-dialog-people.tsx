"use client";

import { PersonSearchAvatar } from "@/components/search/person-collage";
import {
  usePeopleSearch,
  type PersonSearchResult,
} from "@/hooks/use-people-search";
import { navigateToHref } from "@/lib/view-transitions";
import { cn } from "@/lib/utils";
import { useRouter } from "next/navigation";
import { SearchPeopleBoard } from "./search-people-board";
import styles from "./search-gallery.module.css";

interface SearchDialogPeopleProps {
  query: string;
  className?: string;
  onNavigate?: () => void;
  variant?: "cards" | "horizontal";
  selectionMode?: "select" | "navigate";
  selectedPersonId?: number | null;
  onSelectPerson?: (person: PersonSearchResult) => void;
}

export function SearchDialogPeople({
  query,
  className,
  onNavigate,
  variant = "cards",
  selectionMode = "navigate",
  selectedPersonId = null,
  onSelectPerson,
}: SearchDialogPeopleProps) {
  const trimmedQuery = query.trim();
  if (!trimmedQuery) {
    return null;
  }

  return (
    <SearchDialogPeopleResults
      key={trimmedQuery}
      trimmedQuery={trimmedQuery}
      className={className}
      onNavigate={onNavigate}
      variant={variant}
      selectionMode={selectionMode}
      selectedPersonId={selectedPersonId}
      onSelectPerson={onSelectPerson}
    />
  );
}

function SearchDialogPeopleResults({
  trimmedQuery,
  className,
  onNavigate,
  variant,
  selectionMode,
  selectedPersonId,
  onSelectPerson,
}: {
  trimmedQuery: string;
  className?: string;
  onNavigate?: () => void;
  variant: "cards" | "horizontal";
  selectionMode: "select" | "navigate";
  selectedPersonId: number | null;
  onSelectPerson?: (person: PersonSearchResult) => void;
}) {
  const router = useRouter();
  const { people, isLoading, error, loadMore, hasMore } = usePeopleSearch({
    query: trimmedQuery,
  });

  const handlePersonClick = (person: PersonSearchResult) => {
    if (selectionMode === "select") {
      onSelectPerson?.(person);
      return;
    }

    onNavigate?.();
    navigateToHref(router, `/person/${person.id}`);
  };

  if (error) {
    return (
      <div
        className={cn("space-y-2", className)}
        data-testid="search-people-error"
      >
        <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          People
        </p>
        <p className="text-xs text-destructive">{error}</p>
      </div>
    );
  }

  if (people.length === 0 && isLoading) {
    if (variant === "cards") {
      return (
        <p
          className={cn("py-6 text-left text-sm text-[#ded2e5]", className)}
          data-testid="search-people-loading"
          role="status"
        >
          Loading people...
        </p>
      );
    }

    return (
      <div
        className={cn("space-y-2", className)}
        data-testid="search-people-loading"
      >
        <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          People
        </p>
        <p className="text-xs text-muted-foreground">Loading...</p>
      </div>
    );
  }

  if (people.length === 0) {
    if (variant !== "cards") return null;
    return (
      <p
        className="py-10 text-left text-sm text-[#ded2e5]"
        data-testid="search-people-empty"
      >
        No people match &quot;{trimmedQuery}&quot;.
      </p>
    );
  }

  if (variant === "horizontal") {
    return (
      <div
        className={cn("space-y-2.5", className)}
        data-testid="search-people-horizontal"
      >
        <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          People
        </p>
        <div className="flex gap-2 overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {people.map((person) => {
            const isSelected = selectedPersonId === person.id;

            return (
              <button
                key={`dialog-person-h-${person.id}`}
                type="button"
                onClick={() => handlePersonClick(person)}
                className={cn("group w-20 shrink-0 text-left outline-none")}
                aria-label={`View ${person.name}`}
                aria-pressed={
                  selectionMode === "select" ? isSelected : undefined
                }
              >
                <div
                  className={cn(
                    "relative aspect-[3/4] overflow-hidden bg-neutral-900 transition-[filter] duration-150",
                    isSelected
                      ? "brightness-100"
                      : "brightness-[0.92] group-hover:brightness-100 group-active:brightness-[0.88]",
                  )}
                >
                  <PersonSearchAvatar
                    profilePath={person.profile_path}
                    name={person.name}
                  />
                </div>
                <p
                  className={cn(
                    "mt-1.5 truncate text-[11px] font-medium",
                    isSelected ? "text-foreground" : "text-foreground/90",
                  )}
                >
                  {person.name}
                </p>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn(styles.personBoard, className)}
      data-testid="search-people-cards"
    >
      <SearchPeopleBoard
        people={people}
        query={trimmedQuery}
        hasMore={hasMore}
        isLoading={isLoading}
        onLoadMore={() => {
          void loadMore();
        }}
        onNavigate={onNavigate}
      />
    </div>
  );
}
