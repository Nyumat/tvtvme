import "server-only";

const DEFAULT_CHUNK_SIZE = 10;

export async function runInChunks<T, R>(
  items: readonly T[],
  worker: (item: T) => Promise<R>,
  chunkSize = DEFAULT_CHUNK_SIZE,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  const concurrency = Number.isFinite(chunkSize)
    ? Math.max(1, Math.floor(chunkSize))
    : DEFAULT_CHUNK_SIZE;
  let nextIndex = 0;
  let failed = false;

  // Start the next item as soon as a worker finishes, while retaining input order.
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (!failed && nextIndex < items.length) {
        const index = nextIndex++;
        try {
          results[index] = await worker(items[index]!);
        } catch (error) {
          failed = true;
          throw error;
        }
      }
    }),
  );

  return results;
}

export async function firstNonNull<T, R>(
  items: readonly T[],
  worker: (item: T) => Promise<R | null>,
): Promise<R | null> {
  for (const item of items) {
    const result = await worker(item);
    if (result) {
      return result;
    }
  }

  return null;
}
