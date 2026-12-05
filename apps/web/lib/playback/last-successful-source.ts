/**
 * Move `providerId` to the front of a resolve order so the next play tries it
 * first. Pure: no storage. An empty id, or an id that is not already in
 * `order`, leaves the sequence unchanged. Relative order of the other ids is
 * kept, and duplicate copies of the pinned id are dropped.
 */
export const pinLastSuccessfulProvider = (
  order: readonly string[],
  providerId: string | null | undefined,
): string[] => {
  const id = providerId?.trim() ?? "";
  if (!id || !order.includes(id)) {
    return [...order];
  }

  return [id, ...order.filter((candidate) => candidate !== id)];
};

const lastSuccessfulProviders = new Map<string, string>();

const lastSuccessfulStorageKey = (lookupKey: string) =>
  `tvtv:last-provider:${lookupKey}`;

const readStoredProvider = (lookupKey: string): string | null => {
  if (typeof sessionStorage === "undefined") {
    return null;
  }
  try {
    const stored = sessionStorage.getItem(lastSuccessfulStorageKey(lookupKey));
    return stored?.trim() || null;
  } catch {
    return null;
  }
};

/** Remember a provider that actually started playback for this lookup. */
export const rememberLastSuccessfulProvider = (
  lookupKey: string,
  providerId: string,
): void => {
  const key = lookupKey.trim();
  const id = providerId.trim();
  if (!key || !id) {
    return;
  }
  lastSuccessfulProviders.set(key, id);
  if (typeof sessionStorage === "undefined") {
    return;
  }
  try {
    sessionStorage.setItem(lastSuccessfulStorageKey(key), id);
  } catch {
    // The in-memory map still covers this tab when storage is full or blocked.
  }
};

/** Last provider that played this lookup, if it is still known. */
export const readLastSuccessfulProvider = (
  lookupKey: string,
): string | null => {
  const key = lookupKey.trim();
  if (!key) {
    return null;
  }
  const remembered = lastSuccessfulProviders.get(key);
  if (remembered) {
    return remembered;
  }
  const stored = readStoredProvider(key);
  if (stored) {
    lastSuccessfulProviders.set(key, stored);
  }
  return stored;
};
