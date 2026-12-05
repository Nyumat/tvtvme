import { get, set, del } from "idb-keyval";
import type {
  PersistedClient,
  Persister,
} from "@tanstack/react-query-persist-client";

import { legacyStorageKey } from "@/lib/storage/legacy-key";

const IDB_KEY = "tvtvme-query-cache";
const LEGACY_IDB_KEY = legacyStorageKey(IDB_KEY);
const MAX_QUERIES = 60;
const MAX_QUERY_BYTES = 128 * 1024;
const MAX_CACHE_BYTES = 2 * 1024 * 1024;
const WRITE_INTERVAL_MS = 1000;

/** Persist public catalog metadata only, never user or signed playback data. */
export function shouldPersistCatalogQuery(query: {
  queryKey: readonly unknown[];
  state: { status: string };
}): boolean {
  const [namespace, category, mediaType, , field, tab] = query.queryKey;
  if (query.state.status !== "success" || namespace !== "tvtvme") return false;
  if (category === "genres") return true;
  if (category !== "media" || (mediaType !== "movie" && mediaType !== "tv")) {
    return false;
  }
  return (
    query.queryKey.length === 4 ||
    field === "above-fold" ||
    field === "details" ||
    field === "season" ||
    field === "videos" ||
    (field === "tab" &&
      (tab === "videos" || tab === "recommendations" || tab === "similar"))
  );
}

function boundClient(client: PersistedClient): PersistedClient {
  let bytes = 0;
  let count = 0;
  const queries = client.clientState.queries
    .filter(shouldPersistCatalogQuery)
    .sort((left, right) => right.state.dataUpdatedAt - left.state.dataUpdatedAt)
    .filter((query) => {
      if (count >= MAX_QUERIES) return false;
      try {
        const queryBytes = JSON.stringify(query).length * 2;
        if (
          queryBytes > MAX_QUERY_BYTES ||
          bytes + queryBytes > MAX_CACHE_BYTES
        )
          return false;
        bytes += queryBytes;
        count += 1;
        return true;
      } catch {
        return false;
      }
    })
    .slice(0, MAX_QUERIES);
  return { ...client, clientState: { mutations: [], queries } };
}

export function createIDBPersister(): Persister {
  let pending: PersistedClient | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;
  let writes: Promise<void> = Promise.resolve();

  const flush = () => {
    timer = null;
    const client = pending;
    pending = null;
    if (!client) return;
    const requestedGeneration = generation;
    writes = writes
      .then(async () => {
        if (requestedGeneration !== generation) return;
        await set(IDB_KEY, boundClient(client));
        if (LEGACY_IDB_KEY) await del(LEGACY_IDB_KEY);
      })
      .catch((error: unknown) => {
        console.warn("Unable to persist query cache:", error);
      });
  };

  return {
    persistClient: async (client: PersistedClient) => {
      pending = client;
      if (timer === null) {
        timer = setTimeout(flush, WRITE_INTERVAL_MS);
      }
    },
    restoreClient: async () => {
      try {
        let client = await get<PersistedClient>(IDB_KEY);
        if (!client && LEGACY_IDB_KEY) {
          const legacy = await get<PersistedClient>(LEGACY_IDB_KEY);
          if (legacy) {
            client = boundClient(legacy);
            await set(IDB_KEY, client);
            await del(LEGACY_IDB_KEY);
          }
        }
        return client ? boundClient(client) : undefined;
      } catch (error) {
        console.warn("Unable to restore query cache:", error);
        throw error;
      }
    },
    removeClient: async () => {
      generation += 1;
      pending = null;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      try {
        const removal = writes.then(async () => {
          await del(IDB_KEY);
          if (LEGACY_IDB_KEY) await del(LEGACY_IDB_KEY);
        });
        writes = removal.catch(() => undefined);
        await removal;
      } catch (error) {
        console.warn("Unable to remove query cache:", error);
        throw error;
      }
    },
  };
}
