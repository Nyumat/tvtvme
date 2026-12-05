"use client";

import { cn } from "@/lib/utils";

export type SearchContentFilter = "all" | "movie" | "tv" | "person";

const TABS: Array<{ value: SearchContentFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "movie", label: "Movies" },
  { value: "tv", label: "TV" },
  { value: "person", label: "People" },
];

type SearchTypeTabsProps = {
  value: SearchContentFilter;
  onChange: (value: SearchContentFilter) => void;
  className?: string;
  size?: "sm" | "md";
};

export function SearchTypeTabs({
  value,
  onChange,
  className,
  size = "sm",
}: SearchTypeTabsProps) {
  return (
    <div
      role="tablist"
      aria-label="Filter search results"
      className={cn(
        "inline-flex max-w-full gap-1 border-b border-white/10",
        className,
      )}
      data-testid="search-type-tabs"
    >
      {TABS.map((tab) => (
        <button
          key={tab.value}
          type="button"
          role="tab"
          aria-selected={value === tab.value}
          tabIndex={value === tab.value ? 0 : -1}
          onKeyDown={(event) => {
            const index = TABS.findIndex((item) => item.value === tab.value);
            let nextIndex: number;
            if (event.key === "ArrowRight")
              nextIndex = (index + 1) % TABS.length;
            else if (event.key === "ArrowLeft")
              nextIndex = (index - 1 + TABS.length) % TABS.length;
            else if (event.key === "Home") nextIndex = 0;
            else if (event.key === "End") nextIndex = TABS.length - 1;
            else return;
            event.preventDefault();
            const next = TABS[nextIndex];
            onChange(next.value);
            event.currentTarget.parentElement
              ?.querySelector<HTMLButtonElement>(
                `[data-testid="search-type-tab-${next.value}"]`,
              )
              ?.focus();
          }}
          onClick={() => {
            if (value === tab.value) return;
            onChange(tab.value);
          }}
          className={cn(
            "relative border-b-2 border-transparent font-medium transition-colors focus-visible:outline focus-visible:outline-primary",
            size === "sm" ? "px-3 py-2 text-xs" : "px-3 py-2 text-xs",
            value === tab.value
              ? "border-primary text-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
          data-testid={`search-type-tab-${tab.value}`}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}
