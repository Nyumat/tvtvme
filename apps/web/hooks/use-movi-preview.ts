"use client";

import { useFeatureFlagsOptional } from "@/components/providers/feature-flags-provider";
import {
  DEFAULT_EXPERIENCE_DEFAULTS,
  type PlayerEngine,
} from "@/lib/flags/experience-defaults";
import { useCallback, useSyncExternalStore } from "react";

export type { PlayerEngine } from "@/lib/flags/experience-defaults";

export const PLAYER_ENGINE_CHANGE_EVENT = "nyumat:player-engine-change";

// Shared by the switch and player, but never read from or written to storage.
let sessionEngine: PlayerEngine | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const getSnapshot = () => sessionEngine;
const getServerSnapshot = () => null;

export const usePlayerEngine = () => {
  const flags = useFeatureFlagsOptional();
  const siteDefault =
    flags?.experienceDefaults.playerEngine ??
    DEFAULT_EXPERIENCE_DEFAULTS.playerEngine;
  const locked = flags?.experienceDefaults.forcePlayerEngine ?? false;
  const chosen = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot,
  );
  const engine = locked ? siteDefault : (chosen ?? siteDefault);
  const setPlayerEngine = useCallback(
    (next: PlayerEngine) => {
      if (locked) return;
      sessionEngine = next;
      for (const listener of listeners) listener();
      window.dispatchEvent(new CustomEvent(PLAYER_ENGINE_CHANGE_EVENT));
    },
    [locked],
  );
  return { engine, isMovi: engine === "movi", setPlayerEngine, locked };
};

export const useMoviPreview = (): boolean => usePlayerEngine().isMovi;
