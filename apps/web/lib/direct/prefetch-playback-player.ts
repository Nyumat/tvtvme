let playerModulesPromise: Promise<unknown> | null = null;

/** Warm the shell; its selected engine loads independently. */
export function prefetchDirectPlayerModules(): void {
  if (typeof window === "undefined") {
    return;
  }

  if (!playerModulesPromise) {
    playerModulesPromise = import("@/components/media/playback-shell").catch(
      () => {
        playerModulesPromise = null;
      },
    );
  }
}

/** Warm direct player React chunks before playback starts. */
export function prefetchDirectPlaybackPlayer(): void {
  prefetchDirectPlayerModules();
}
