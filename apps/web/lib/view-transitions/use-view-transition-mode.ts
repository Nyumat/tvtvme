"use client";

import { useCallback, useSyncExternalStore } from "react";
import {
  getViewTransitionMode,
  type ViewTransitionMode,
} from "@/lib/view-transitions/capabilities";

const subscribe = () => () => undefined;

/**
 * Resolves the view-transition mode on the client while rendering `framer`
 * during SSR and hydration. This keeps the server HTML and the first client
 * render identical (avoids hydration mismatches) and re-renders with the real
 * capability once hydrated.
 */
export function useViewTransitionMode(): ViewTransitionMode {
  const getSnapshot = useCallback(() => getViewTransitionMode(), []);
  const getServerSnapshot = useCallback((): ViewTransitionMode => "framer", []);

  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
