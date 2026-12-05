"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSession } from "next-auth/react";

import { clearSignedInLedger } from "@/lib/playback/progress-ledger-facade";
import { hydrateSignedInPlaybackLedger } from "@/lib/playback/hydrate-playback-ledger";
import { PLAYBACK_PROGRESS_SYNCED_EVENT } from "@/lib/playback/progress-change-events";
import { queryKeys } from "@/lib/query-keys";
import { useAppSettingsStore } from "@/lib/stores/app-settings-store";
import {
  readDisableHeroTrailersClient,
  readDisableHoverSoundClient,
} from "@/lib/user/browse-preferences-store";
import { prewarmPersonalizedHome } from "@/lib/personalization/personalized-home-client";

export function StorageHydrationProvider() {
  const queryClient = useQueryClient();
  const { data: session, status } = useSession();

  useEffect(() => {
    // Apply device-saved browse prefs after hydration so SSR markup matches.
    const state = useAppSettingsStore.getState();
    const next: { disableHeroTrailers?: boolean; disableHoverSound?: boolean } =
      {};
    const heroTrailers = readDisableHeroTrailersClient();
    const hoverSound = readDisableHoverSoundClient();
    if (heroTrailers !== null && heroTrailers !== state.disableHeroTrailers) {
      next.disableHeroTrailers = heroTrailers;
    }
    if (hoverSound !== null && hoverSound !== state.disableHoverSound) {
      next.disableHoverSound = hoverSound;
    }
    if (Object.keys(next).length > 0) {
      useAppSettingsStore.setState(next);
    }
  }, []);

  useEffect(() => {
    const onSynced = (event: Event) => {
      const detail: unknown = (event as CustomEvent<unknown>).detail;
      if (
        !session?.user?.id ||
        !detail ||
        typeof detail !== "object" ||
        !("userId" in detail) ||
        detail.userId !== session.user.id
      )
        return;
      // Refresh signed-in home rows only after a successful server save, not
      // on each local playback tick. Inactive queries are just marked stale.
      void queryClient.invalidateQueries({ queryKey: queryKeys.watchlist() });
    };
    window.addEventListener(PLAYBACK_PROGRESS_SYNCED_EVENT, onSynced);
    return () =>
      window.removeEventListener(PLAYBACK_PROGRESS_SYNCED_EVENT, onSynced);
  }, [queryClient, session?.user?.id]);

  useEffect(() => {
    if (status === "loading") {
      return;
    }

    const userId = session?.user?.id;
    if (!userId) {
      clearSignedInLedger();
      return;
    }

    let active = true;
    const controller = new AbortController();
    void hydrateSignedInPlaybackLedger(userId, controller.signal)
      .then(() => {
        if (active) prewarmPersonalizedHome(queryClient, userId);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      controller.abort();
    };
  }, [queryClient, session?.user?.id, status]);

  return null;
}
