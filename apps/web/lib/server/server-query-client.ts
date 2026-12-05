import "server-only";

import { queryGcTime, queryStaleTime } from "@/lib/cache-policy";
import { QueryClient } from "@tanstack/react-query";
import { connection } from "next/server";

const CATALOG_STALE_MS = 10 * 60 * 1000;
const CATALOG_GC_MS = 60 * 60 * 1000;

/**
 * React Query stamps cache entries with `Date.now()` on write. Opt into
 * request-time rendering before creating or hydrating a server QueryClient.
 */
export async function createServerQueryClient(): Promise<QueryClient> {
  await connection();
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: queryStaleTime(CATALOG_STALE_MS),
        gcTime: queryGcTime(CATALOG_GC_MS),
        retry: 1,
        refetchOnWindowFocus: false,
      },
    },
  });
}
