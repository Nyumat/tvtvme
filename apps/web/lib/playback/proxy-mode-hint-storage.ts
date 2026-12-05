import { readStorageItem, writeStorageItem } from "@/lib/storage/legacy-key";

const PROXY_MODE_HINT_SEEN_KEY = "tvtvme:proxy-mode-hint-seen";

export function hasSeenProxyModeHint(): boolean {
  try {
    return readStorageItem(localStorage, PROXY_MODE_HINT_SEEN_KEY) === "true";
  } catch {
    return false;
  }
}

export function rememberProxyModeHintSeen(): void {
  try {
    writeStorageItem(localStorage, PROXY_MODE_HINT_SEEN_KEY, "true");
  } catch {
    void 0;
  }
}
