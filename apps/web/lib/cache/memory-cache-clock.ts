/**
 * Monotonic clock for in-process TTL caches.
 * Next.js blocks `Date.now()` during static prerender; `performance.now()` is
 * allowed for measurement-style expiry within a single runtime.
 */
export const readMemoryCacheClock = (): number => performance.now();
