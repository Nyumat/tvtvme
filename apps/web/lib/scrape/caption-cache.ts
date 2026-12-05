/** Bounded validated-resource cache. A request abort only cancels work with no remaining subscribers. */
export function createCaptionCache<T>(options: {
  maxBytes: number;
  maxEntries: number;
  freshMs: number;
  staleMs: number;
  sizeOf: (value: T) => number;
  now?: () => number;
}) {
  const now = options.now ?? Date.now;
  const entries = new Map<
    string,
    { value: T; storedAt: number; bytes: number }
  >();
  const pending = new Map<
    string,
    { controller: AbortController; promise: Promise<T>; subscribers: number }
  >();
  let totalBytes = 0;
  const remove = (key: string) => {
    const entry = entries.get(key);
    if (entry) totalBytes -= entry.bytes;
    entries.delete(key);
  };
  return {
    async get(
      key: string,
      load: (signal: AbortSignal) => Promise<T>,
      signal: AbortSignal,
      allowStale: (error: unknown) => boolean,
    ): Promise<{ value: T; cache: "hit" | "miss" | "stale" }> {
      signal.throwIfAborted();
      const entry = entries.get(key);
      if (entry && now() - entry.storedAt < options.freshMs) {
        entries.delete(key);
        entries.set(key, entry);
        return { value: entry.value, cache: "hit" };
      }
      if (entry && now() - entry.storedAt >= options.staleMs) remove(key);
      let work = pending.get(key);
      if (!work || work.controller.signal.aborted) {
        const controller = new AbortController();
        const promise = Promise.resolve()
          .then(() => load(controller.signal))
          .then((value) => {
            if (controller.signal.aborted) throw controller.signal.reason;
            const bytes = options.sizeOf(value);
            if (bytes <= options.maxBytes) {
              remove(key);
              while (
                entries.size &&
                (entries.size >= options.maxEntries ||
                  totalBytes + bytes > options.maxBytes)
              ) {
                const oldest = entries.keys().next().value;
                if (oldest === undefined) break;
                remove(oldest);
              }
              entries.set(key, { value, storedAt: now(), bytes });
              totalBytes += bytes;
            }
            return value;
          });
        work = { controller, promise, subscribers: 0 };
        const thisWork = work;
        pending.set(key, work);
        void promise
          .finally(() => {
            if (pending.get(key) === thisWork) pending.delete(key);
          })
          .catch(() => undefined);
      }
      const current = work;
      current.subscribers += 1;
      try {
        const value = await new Promise<T>((resolve, reject) => {
          const onAbort = () =>
            reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
          signal.addEventListener("abort", onAbort, { once: true });
          if (signal.aborted) onAbort();
          void current.promise
            .then(resolve, reject)
            .finally(() => signal.removeEventListener("abort", onAbort));
        });
        signal.throwIfAborted();
        return { value, cache: "miss" };
      } catch (error) {
        signal.throwIfAborted();
        const stale = entries.get(key);
        if (
          stale &&
          now() - stale.storedAt < options.staleMs &&
          allowStale(error)
        ) {
          return { value: stale.value, cache: "stale" };
        }
        throw error;
      } finally {
        current.subscribers -= 1;
        if (current.subscribers === 0 && pending.get(key) === current)
          current.controller.abort();
      }
    },
  };
}
