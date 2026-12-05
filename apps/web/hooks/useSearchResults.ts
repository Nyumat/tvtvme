"use client";

import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { queryStaleTime } from "@/lib/cache-policy";
import { fetchCombinedGenres, fetchSearchResults } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";
import type { CanonicalMediaCard } from "@/lib/domain/typings";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";

export interface UseSearchResultsState {
  items: CanonicalMediaCard[];
  currentPage: number;
  totalPages: number;
  totalResults: number;
  isLoading: boolean;
  isFetching: boolean;
  error: string | null;
  selectedGenreIds: string[];
  allGenres: { [key: number]: string };
  genresLoading: boolean;
  currentQuery: string;
}

export interface UseSearchResultsComputed {
  filteredItems: CanonicalMediaCard[];
  genreOptions: Array<{ label: string; value: string }>;
}

export interface UseSearchResultsActions {
  setCurrentPage: (page: number) => void;
  setSelectedGenreIds: (ids: string[]) => void;
  refetch: () => void;
}

export interface UseSearchResultsReturn
  extends UseSearchResultsState,
    UseSearchResultsComputed,
    UseSearchResultsActions {}

export const useSearchResults = (query: string): UseSearchResultsReturn => {
  const [selectedGenreIds, setSelectedGenreIds] = useState<string[]>([]);
  const trimmedQuery = query.trim();
  const debouncedQuery = useDebouncedValue(trimmedQuery, 300);
  const isDebouncing = trimmedQuery !== debouncedQuery;
  const [pagination, setPagination] = useState({
    query: debouncedQuery,
    page: 1,
  });
  const currentPage = pagination.query === debouncedQuery ? pagination.page : 1;
  const setCurrentPage = useCallback(
    (page: number) => {
      setPagination({
        query: debouncedQuery,
        page: Number.isFinite(page) ? Math.max(1, Math.trunc(page)) : 1,
      });
    },
    [debouncedQuery],
  );
  if (pagination.query !== debouncedQuery) {
    setPagination({ query: debouncedQuery, page: 1 });
  }

  const genresQuery = useQuery({
    queryKey: queryKeys.combinedGenres(),
    queryFn: fetchCombinedGenres,
    staleTime: queryStaleTime(30 * 60 * 1000), // 30 minutes - genres rarely change
  });

  const searchQuery = useQuery({
    queryKey: queryKeys.searchResults(debouncedQuery, currentPage),
    queryFn: ({ signal }) =>
      fetchSearchResults(debouncedQuery, currentPage, signal),
    enabled: !!debouncedQuery,
    staleTime: queryStaleTime(5 * 60 * 1000), // 5 minutes
    gcTime: 5 * 60 * 1000,
    placeholderData: keepPreviousData,
  });

  const items = useMemo(
    () => searchQuery.data?.media ?? [],
    [searchQuery.data],
  );

  const filteredItems = useMemo(() => {
    if (selectedGenreIds.length === 0) return items;
    return items.filter((item) =>
      item.genre_ids?.some((genreId) =>
        selectedGenreIds.includes(genreId.toString()),
      ),
    );
  }, [items, selectedGenreIds]);

  const genreOptions = useMemo(
    () =>
      Object.entries(genresQuery.data ?? {})
        .map(([id, name]) => ({
          label: name,
          value: id,
        }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [genresQuery.data],
  );

  const refetch = useCallback(() => {
    searchQuery.refetch();
  }, [searchQuery]);

  return {
    items,
    currentPage,
    totalPages: searchQuery.data?.totalPages ?? 1,
    totalResults: searchQuery.data?.totalResults ?? 0,
    isLoading: isDebouncing || searchQuery.isLoading,
    isFetching: isDebouncing || searchQuery.isFetching,
    error: searchQuery.error?.message ?? null,
    selectedGenreIds,
    allGenres: genresQuery.data ?? {},
    genresLoading: genresQuery.isLoading,
    currentQuery: debouncedQuery,
    filteredItems,
    genreOptions,
    setCurrentPage,
    setSelectedGenreIds,
    refetch,
  };
};

export type UseSearchResults = typeof useSearchResults;
