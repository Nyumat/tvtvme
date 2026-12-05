import type { QueryClient } from "@tanstack/react-query";

import { queryStaleTime } from "@/lib/cache-policy";
import type { PersonalizedHomeData } from "@/lib/personalization/personalized-home-types";
import {
  parsePersonalizedHomeResponse,
  type PersonalizedHomeResponseWire,
  type PersonalizedHomeSection,
} from "@/lib/personalization/personalized-home-types";
import { queryKeys } from "@/lib/query-keys";

export type {
  PersonalizedHomeData,
  PersonalizedUpNextItem,
} from "@/lib/personalization/personalized-home-types";

export { parsePersonalizedHomeResponse };

export async function fetchPersonalizedHome(options?: {
  section?: PersonalizedHomeSection;
  signal?: AbortSignal;
}): Promise<PersonalizedHomeData> {
  const url = options?.section
    ? `/api/home/personalized?section=${options.section}`
    : "/api/home/personalized";
  const response = await fetch(url, {
    signal: options?.signal,
    cache: "no-store",
  });

  if (response.status === 401) {
    return {
      recentlyWatched: [],
      upNext: [],
      becauseYouWatched: null,
    };
  }

  if (!response.ok) {
    throw new Error("Failed to fetch personalized home");
  }

  const wire = (await response.json()) as PersonalizedHomeResponseWire;
  return parsePersonalizedHomeResponse(wire);
}

export const PERSONALIZED_HOME_STALE_MS = 5 * 60_000;

/** Warm the lightweight section; recommendations wait for the home rows to mount. */
export function prewarmPersonalizedHome(
  queryClient: QueryClient,
  userId?: string,
): void {
  if (!userId) return;
  void queryClient
    .prefetchQuery({
      queryKey: queryKeys.personalizedHome(userId, "recentlyWatched"),
      queryFn: ({ signal }) =>
        fetchPersonalizedHome({ section: "recentlyWatched", signal }),
      staleTime: queryStaleTime(PERSONALIZED_HOME_STALE_MS),
    })
    .catch(() => undefined);
}
