"use client";

import type { Session } from "next-auth";
import { getSession } from "next-auth/react";

// Only used for the emergency fallback when no `SessionProvider` has seeded the
// snapshot (e.g. tests). In the app the provider feeds us synchronously, so this
// path should never run.
const FALLBACK_TTL_MS = 300_000;
const FALLBACK_TIMEOUT_MS = 2_000;

let snapshot: Session | null = null;
let seeded = false;
let fallbackAt = 0;
let fallback: Promise<Session | null> | null = null;
let seedResolvers: Array<(session: Session | null) => void> = [];

/**
 * Seed the shared session cache from the `SessionProvider` context. Mounted via
 * `<SessionSnapshotSync/>` so that once the provider resolves, callers can read
 * the session without ever touching `/api/auth/session`.
 */
export const setClientSession = (session: Session | null): void => {
  snapshot = session;
  seeded = true;
  fallback = Promise.resolve(session);
  fallbackAt = Date.now();

  const resolvers = seedResolvers;
  seedResolvers = [];
  for (const resolve of resolvers) {
    resolve(session);
  }
};

const fetchFallbackSession = (): Promise<Session | null> => {
  const now = Date.now();
  if (!fallback || now - fallbackAt > FALLBACK_TTL_MS) {
    fallbackAt = now;
    // Never broadcast: the provider in this tab already owns the session, and
    // other tabs have their own provider/seed.
    fallback = getSession({ broadcast: false }).catch(() => null);
  }
  return fallback;
};

/**
 * Shared client session lookup. `next-auth/react`'s `getSession()` hits
 * `/api/auth/session` on every call with no dedupe; several independent callers
 * (progress sync, settings patch, …) were each firing their own request.
 *
 * When the `SessionProvider` snapshot is available we return it directly. If a
 * caller fires before the provider resolves, we wait for it rather than issuing
 * our own request. Only when nothing seeds (no provider, e.g. tests) do we fall
 * back to a single, TTL-cached, non-broadcasting request.
 */
export const getCachedSession = (): Promise<Session | null> => {
  if (seeded) {
    return Promise.resolve(snapshot);
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (session: Session | null) => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(session);
    };

    seedResolvers.push(finish);
    setTimeout(() => {
      if (settled) {
        return;
      }
      void fetchFallbackSession().then(finish);
    }, FALLBACK_TIMEOUT_MS);
  });
};

export const invalidateCachedSession = () => {
  seeded = false;
  snapshot = null;
  fallback = null;
  fallbackAt = 0;
};
