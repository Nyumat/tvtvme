import "server-only";

import { cacheLife } from "next/cache";
import type { Session } from "next-auth";
import { auth } from "@/auth";

/**
 * Read the request session for the root layout.
 *
 * `auth()` reads `headers()` and, for signed-in users, `@auth/core` calls
 * `new Date()` to compute the session expiry. Both are request-time values, so
 * calling `auth()` directly in the app shell makes the prerender fail with
 * "encountered the unstable value `new Date()` while prerendering".
 *
 * `'use cache: private'` is the framework-sanctioned way to read request APIs
 * (cookies/headers) inside a cache scope. It runs at request time and is
 * excluded from the static shell, while a `stale` of at least 5 minutes lets
 * the App Shell carry the seeded session for client navigations.
 */
export async function getServerSession(): Promise<Session | null> {
  "use cache: private";
  cacheLife({ stale: 300 });
  return auth();
}
