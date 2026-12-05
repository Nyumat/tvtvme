"use client";

import { cn } from "@/lib/utils";
import { Search, X } from "lucide-react";
import {
  forwardRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from "react";
import {
  SearchPageFlareBase,
  SearchPageFlareChild,
  SearchPageFlareLight,
} from "./search-page-flare";

type SearchPageHeroInputProps = {
  value: string;
  placeholder: string;
  onValueChange: (value: string) => void;
  onClear: () => void;
  isSticky?: boolean;
  className?: string;
  hint?: string;
};

export const SearchPageHeroInput = forwardRef<
  HTMLInputElement,
  SearchPageHeroInputProps
>(function SearchPageHeroInput(
  {
    value,
    placeholder,
    onValueChange,
    onClear,
    isSticky = false,
    className,
    hint,
  },
  ref,
) {
  const [focused, setFocused] = useState(false);
  const showSolidBackground = focused || isSticky;

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    onValueChange(event.target.value);
  };

  const handleClear = () => {
    onClear();
    if (ref && typeof ref !== "function" && ref.current) {
      ref.current.focus();
    }
  };

  const handleIconKeyUp = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (ref && typeof ref !== "function" && ref.current) {
        ref.current.focus();
      }
    }
  };

  return (
    <SearchPageFlareBase
      className={cn(
        "search-page-flare-hover group flex flex-col rounded-[28px] border backdrop-blur-md transition-[background-color,border-color,box-shadow] duration-300 sm:flex-row sm:items-center",
        showSolidBackground
          ? "border-[#5c0e58] bg-card shadow-lg"
          : "border-white/20 bg-white/10",
        focused && "search-page-flare-enabled",
        className,
      )}
    >
      <SearchPageFlareLight
        enabled={focused}
        className="rounded-[28px]"
        backgroundClass={cn(
          "transition-colors",
          focused ? "bg-card" : "bg-card/80",
        )}
      />
      <SearchPageFlareChild className="flex flex-1 flex-col">
        <div
          role="button"
          tabIndex={0}
          aria-label="Focus search"
          onKeyUp={handleIconKeyUp}
          onClick={() => {
            if (ref && typeof ref !== "function" && ref.current) {
              ref.current.focus();
            }
          }}
          className={cn(
            "absolute bottom-0 top-0 z-10 flex cursor-pointer items-center text-muted-foreground transition-colors duration-300 left-3 max-h-11 md:left-5 md:max-h-14",
            focused && "text-[#7a1474]",
          )}
        >
          <Search className="size-4 md:size-5" aria-hidden />
        </div>

        <input
          ref={ref}
          type="search"
          name="search"
          value={value}
          placeholder={placeholder}
          autoComplete="off"
          aria-label={placeholder}
          aria-describedby={hint ? "search-short-query-hint" : undefined}
          onChange={handleChange}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          className={cn(
            "h-11 w-full flex-1 bg-transparent text-foreground caret-[#7a1474] transition-colors duration-300 focus:outline-none selection:bg-[#5c0e58]/45 selection:text-foreground md:h-14",
            "px-3 py-2 pl-10 text-sm md:px-4 md:py-4 md:pl-12 md:text-base",
            hint && "pr-40 md:pr-44",
            "placeholder:text-muted-foreground",
            "[&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden",
          )}
        />

        {hint ? (
          <span
            id="search-short-query-hint"
            data-testid="search-short-query-hint"
            role="status"
            className="pointer-events-none absolute right-12 top-1/2 z-10 max-w-[46%] -translate-y-1/2 truncate text-xs text-muted-foreground"
          >
            {hint}
          </span>
        ) : null}

        {value.length > 0 ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={handleClear}
            className="absolute bottom-0 right-2 top-0 my-auto flex h-10 w-10 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-[transform,background-color,color] duration-200 hover:bg-white/10 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring active:scale-110"
          >
            <X className="size-4" />
          </button>
        ) : null}
      </SearchPageFlareChild>
    </SearchPageFlareBase>
  );
});
