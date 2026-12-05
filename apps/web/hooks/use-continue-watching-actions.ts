"use client";

import { loginHref } from "@/lib/auth/callback-url";
import { applyContinueWatchingComplete } from "@/lib/watchlist/apply-continue-watching-complete";
import {
  continueWatchingTitleKey,
  dismissContinueWatchingTitle,
} from "@/lib/playback/continue-watching-dismiss";
import { watchlistStatusAfterComplete } from "@/lib/playback/continue-watching-complete";
import type { RecentlyWatchedItem } from "@/lib/playback/recently-watched";
import {
  getSignedInLedgerUserId,
  removeTitleFromPlaybackLedger,
} from "@/lib/playback/progress-ledger-facade";
import { removeVidsrcTitleProgress } from "@/lib/playback/vidsrc-progress-storage";
import { queryKeys } from "@/lib/query-keys";
import { useQueryClient } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { useCallback, useState } from "react";
import { toast } from "sonner";

export function useContinueWatchingActions() {
  const queryClient = useQueryClient();
  const { data: session } = useSession();
  const userId = session?.user?.id ?? null;
  const isSignedIn = Boolean(userId);
  const [pendingCompleteKey, setPendingCompleteKey] = useState<string | null>(
    null,
  );
  const [dismissRevision, setDismissRevision] = useState(0);

  const markComplete = useCallback(
    async (item: RecentlyWatchedItem) => {
      setPendingCompleteKey(
        continueWatchingTitleKey(item.mediaType, item.contentId),
      );
      const dismissSaved = dismissContinueWatchingTitle(
        item.mediaType,
        item.contentId,
        Math.max(Date.now(), item.updatedAt),
      );
      setDismissRevision((revision) => revision + 1);

      const status = watchlistStatusAfterComplete({
        mediaType: item.mediaType,
        seasonNumber: item.seasonNumber,
        episodeNumber: item.episodeNumber,
        lastAiredSeason: item.lastAiredSeason,
        lastAiredEpisode: item.lastAiredEpisode,
        showStatus: item.showStatus,
        hasNextEpisode: item.hasNextEpisode,
      });

      try {
        if (isSignedIn) {
          const dismissed = await dismissSaved;
          if (!dismissed) {
            throw new Error("Failed to dismiss continue watching");
          }
          await applyContinueWatchingComplete({
            contentId: item.contentId,
            mediaType: item.mediaType,
            status,
            seasonNumber: item.seasonNumber,
            episodeNumber: item.episodeNumber,
          });
          await queryClient.invalidateQueries({
            queryKey: queryKeys.watchlist(),
          });
          await queryClient.invalidateQueries({
            queryKey: queryKeys.personalizedHome(),
          });
        } else {
          toast("Marked as complete on this device", {
            description: "Make an account to sync across devices.",
            action: {
              label: "Sign in",
              onClick: () => {
                window.location.assign(
                  loginHref(
                    `${window.location.pathname}${window.location.search}`,
                  ),
                );
              },
            },
          });
        }
      } catch {
        toast.error("Couldn't update watchlist");
      } finally {
        setPendingCompleteKey(null);
      }
    },
    [isSignedIn, queryClient],
  );

  const removeFromHistory = useCallback(
    async ({ mediaType, contentId }: RecentlyWatchedItem) => {
      if (getSignedInLedgerUserId() !== userId) return;
      setPendingCompleteKey(continueWatchingTitleKey(mediaType, contentId));
      const title = { mediaType, contentId };

      try {
        if (userId) {
          const response = await fetch("/api/watchlist/progress", {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(title),
          });
          if (!response.ok) throw new Error("Failed to remove watch history");
        } else {
          removeVidsrcTitleProgress(title);
        }

        removeTitleFromPlaybackLedger(title, userId);
        if (userId) {
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: queryKeys.watchlist() }),
            queryClient.invalidateQueries({
              queryKey: queryKeys.personalizedHome(),
            }),
          ]);
        }
        toast.success("Removed from watch history");
      } catch {
        toast.error("Couldn't remove from watch history");
      } finally {
        setPendingCompleteKey(null);
      }
    },
    [queryClient, userId],
  );

  return {
    markComplete,
    removeFromHistory,
    pendingCompleteKey,
    dismissRevision,
  };
}
