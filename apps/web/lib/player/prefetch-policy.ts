type PrefetchConnection = {
  saveData?: boolean;
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
};

/** Speculative playback work only runs on a visible page with adequate bandwidth. */
export function canPrefetchPlayback(): boolean {
  if (typeof navigator === "undefined" || typeof document === "undefined")
    return false;
  if (!navigator.onLine || document.visibilityState !== "visible") return false;
  const connection = (
    navigator as Navigator & { connection?: PrefetchConnection }
  ).connection;
  return (
    !connection?.saveData &&
    !["slow-2g", "2g"].includes(connection?.effectiveType ?? "") &&
    !(connection?.downlink !== undefined && connection.downlink < 1.5) &&
    !(connection?.rtt !== undefined && connection.rtt > 500)
  );
}

export const PLAYBACK_PREFETCH_INTENT_EVENT = "nyumat:playback-prefetch-intent";

export function notifyPlaybackPrefetchIntent(): void {
  if (canPrefetchPlayback())
    window.dispatchEvent(new Event(PLAYBACK_PREFETCH_INTENT_EVENT));
}
