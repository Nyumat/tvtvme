import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { usePlaybackProgress } from "@/hooks/use-playback-progress";
import { setClientSession } from "@/lib/auth/client-session";
import {
  clearSignedInLedger,
  GUEST_PLAYBACK_LEDGER_STORAGE_KEY,
  resetGuestLedger,
} from "@/lib/playback/progress-ledger-facade";
import { rememberLastTvEpisode } from "@/lib/playback/progress-storage";

describe("logged-out playback resume", () => {
  beforeEach(() => {
    clearSignedInLedger();
    resetGuestLedger();
    setClientSession(null);
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    { mediaType: "movie" as const, contentId: 550 },
    {
      mediaType: "tv" as const,
      contentId: 1399,
      seasonNumber: 2,
      episodeNumber: 4,
    },
  ])(
    "resumes $mediaType from device storage without an account",
    async (key) => {
      const first = renderHook(() => usePlaybackProgress(key));
      expect(first.result.current.resumeTime).toBe(0);
      await act(async () => {
        first.result.current.persistImmediate(1200, 7200);
      });
      first.unmount();

      // Clear module state, retaining only the browser snapshot as a reload does.
      const snapshot = window.localStorage.getItem(
        GUEST_PLAYBACK_LEDGER_STORAGE_KEY,
      );
      expect(snapshot).not.toBeNull();
      resetGuestLedger();
      window.localStorage.setItem(GUEST_PLAYBACK_LEDGER_STORAGE_KEY, snapshot!);
      if (key.mediaType === "tv") {
        rememberLastTvEpisode(
          key.contentId,
          key.seasonNumber,
          key.episodeNumber,
        );
      }

      const resumed = renderHook(() => usePlaybackProgress(key));
      expect(resumed.result.current.resumeTime).toBe(1200);
      expect(fetch).not.toHaveBeenCalled();
      resumed.unmount();
    },
  );
});
