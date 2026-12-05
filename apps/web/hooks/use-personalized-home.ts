"use client";

import { queryStaleTime } from "@/lib/cache-policy";
import {
  fetchPersonalizedHome,
  PERSONALIZED_HOME_STALE_MS,
  type PersonalizedHomeData,
} from "@/lib/personalization/personalized-home-client";
import { queryKeys } from "@/lib/query-keys";
import type { PersonalizedHomeSection } from "@/lib/personalization/personalized-home-types";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { useCallback, useState } from "react";

const emptyPersonalizedHome: PersonalizedHomeData = {
  recentlyWatched: [],
  upNext: [],
  becauseYouWatched: null,
};

export function usePersonalizedHome(options?: {
  enabled?: boolean;
  section?: PersonalizedHomeSection;
  initialData?: PersonalizedHomeData;
}) {
  const queryClient = useQueryClient();
  const { data: session, status: sessionStatus } = useSession();
  const userId = session?.user?.id;
  const isSignedIn = Boolean(userId);
  const enabled = options?.enabled ?? true;
  const section = options?.section;
  const initialData = options?.initialData;
  const [initialDataUpdatedAt] = useState(() => Date.now());

  const query = useQuery({
    queryKey: queryKeys.personalizedHome(userId, section),
    queryFn: ({ signal }) => fetchPersonalizedHome({ section, signal }),
    enabled: enabled && isSignedIn,
    ...(initialData ? { initialData, initialDataUpdatedAt } : {}),
    staleTime: queryStaleTime(PERSONALIZED_HOME_STALE_MS),
    refetchOnWindowFocus: false,
    refetchOnMount: false,
  });

  const invalidate = useCallback(async () => {
    await queryClient.invalidateQueries({
      queryKey: queryKeys.personalizedHome(),
    });
  }, [queryClient]);

  const data = isSignedIn
    ? (query.data ?? initialData ?? emptyPersonalizedHome)
    : (initialData ?? emptyPersonalizedHome);

  return {
    recentlyWatched: data.recentlyWatched,
    upNext: data.upNext,
    becauseYouWatched: data.becauseYouWatched,
    isLoading:
      !initialData &&
      enabled &&
      isSignedIn &&
      (sessionStatus === "loading" || query.isLoading),
    isError: isSignedIn && query.isError,
    isSignedIn,
    invalidate,
  };
}
