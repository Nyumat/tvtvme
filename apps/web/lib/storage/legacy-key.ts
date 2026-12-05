const CURRENT_PREFIX = "tvtvme";
const LEGACY_PREFIX = "nyumatflix";

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Previous brand prefix, keeping the same separator and suffix. */
export function legacyStorageKey(key: string): string | null {
  const index = key.indexOf(CURRENT_PREFIX);
  if (index < 0) return null;
  return (
    key.slice(0, index) +
    LEGACY_PREFIX +
    key.slice(index + CURRENT_PREFIX.length)
  );
}

const hasValue = (value: string | null): value is string =>
  value != null && value !== "";

export function readStorageItem(
  storage: StorageLike,
  key: string,
): string | null {
  const current = storage.getItem(key);
  if (hasValue(current)) return current;

  const legacyKey = legacyStorageKey(key);
  if (!legacyKey) return current;

  const legacy = storage.getItem(legacyKey);
  if (!hasValue(legacy)) return current;

  try {
    storage.setItem(key, legacy);
    storage.removeItem(legacyKey);
  } catch {
    // Return the legacy value when the new key cannot be written.
  }
  return legacy;
}

export function writeStorageItem(
  storage: StorageLike,
  key: string,
  value: string,
): void {
  storage.setItem(key, value);
  const legacyKey = legacyStorageKey(key);
  if (!legacyKey) return;
  try {
    storage.removeItem(legacyKey);
  } catch {
    // The new key is already written.
  }
}

export function removeStorageItem(storage: StorageLike, key: string): void {
  const legacyKey = legacyStorageKey(key);
  let failure: unknown;
  try {
    storage.removeItem(key);
  } catch (error) {
    failure = error;
  }
  if (legacyKey) {
    try {
      storage.removeItem(legacyKey);
    } catch (error) {
      if (failure === undefined) failure = error;
    }
  }
  if (failure !== undefined) throw failure;
}
