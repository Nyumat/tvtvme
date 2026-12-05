/** Shared dev vs production cache behavior. */

export const IS_DEV = process.env.NODE_ENV === "development";

export const PERF_DEV_CACHE = process.env.PERF_DEV_CACHE === "1";

const useProductionLikeCache = !IS_DEV || PERF_DEV_CACHE;

/** React Query `staleTime` — always fresh in dev unless PERF_DEV_CACHE=1. */
export function queryStaleTime(productionMs: number): number {
  return useProductionLikeCache ? productionMs : 0;
}

/**
 * `staleTime` for deterministic, server-backed detail data (season lists,
 * anime season maps, server availability) that several hooks observe under the
 * same key. Unlike `queryStaleTime`, this stays non-zero in dev so a second
 * observer reuses the cached/in-flight result instead of refetching on mount.
 */
export function queryDetailStaleTime(productionMs: number): number {
  return productionMs;
}

/**
 * `gcTime` for detail data a shared-element transition reads on return
 * navigation (cast grids). Unlike `queryGcTime`, this stays non-zero in dev so
 * a card's morph target survives the detail page unmounting instead of being
 * evicted, which would leave the incoming snapshot without a partner.
 */
export function queryDetailGcTime(productionMs: number): number {
  return productionMs;
}

/** React Query `gcTime` — drop immediately in dev unless PERF_DEV_CACHE=1. */
export function queryGcTime(productionMs: number): number {
  return useProductionLikeCache ? productionMs : 0;
}

/** Next.js `fetch` `revalidate` — no ISR cache in dev unless PERF_DEV_CACHE=1. */
export function fetchRevalidateSeconds(productionSeconds: number): number {
  return useProductionLikeCache ? productionSeconds : 0;
}

export const DEV_CACHE_CONTROL = "no-store, no-cache, must-revalidate";
