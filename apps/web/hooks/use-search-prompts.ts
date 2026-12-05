"use client";

import type { SearchPromptsResponse } from "@/lib/search/search-prompts";
import type { CanonicalMediaCard } from "@/lib/domain/typings";
import { queryKeys } from "@/lib/query-keys";
import { useQuery } from "@tanstack/react-query";

const EMPTY_TRENDING: CanonicalMediaCard[] = [];

async function fetchSearchPrompts(
  signal?: AbortSignal,
): Promise<SearchPromptsResponse> {
  const response = await fetch("/api/search-prompts", { signal });

  if (!response.ok) {
    throw new Error("Search prompts failed");
  }

  const data = (await response.json()) as SearchPromptsResponse;
  return {
    trending: data.trending ?? [],
  };
}

export function useSearchPrompts() {
  const { data, isLoading, isError } = useQuery({
    queryKey: queryKeys.searchPrompts(),
    queryFn: ({ signal }) => fetchSearchPrompts(signal),
    staleTime: 30 * 60 * 1000,
  });

  return {
    trending: data?.trending ?? EMPTY_TRENDING,
    isLoading,
    isError,
  };
}
