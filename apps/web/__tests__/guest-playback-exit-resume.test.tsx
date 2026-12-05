import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { usePlaybackSession } from "@/components/media/playback/use-playback-session";
import { setClientSession } from "@/lib/auth/client-session";
import {
  clearSignedInLedger,
  GUEST_PLAYBACK_LEDGER_STORAGE_KEY,
  resetGuestLedger,
} from "@/lib/playback/progress-ledger-facade";
import { flushPlaybackProgress } from "@/lib/playback/progress-flush";
import {
  getPlaybackProgress,
  getRememberedLastTvEpisode,
  rememberLastTvEpisode,
  setPlaybackProgress,
} from "@/lib/playback/progress-storage";

const episode = {
  mediaType: "tv" as const,
  contentId: 1399,
  seasonNumber: 2,
  episodeNumber: 4,
};

describe("guest episode resume when leaving playback", () => {
  beforeEach(() => {
    clearSignedInLedger();
    resetGuestLedger();
    setClientSession(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("saves before returning even when a browser lock queue is blocked", () => {
    const request = vi.fn(
      () =>
        new Promise<void>(() => {
          /* Simulate a lock that never becomes available. */
        }),
    );
    vi.stubGlobal("navigator", { locks: { request } });

    setPlaybackProgress(episode, { watched: 1200, duration: 3600 });
    rememberLastTvEpisode(1399, 2, 4);

    expect(getPlaybackProgress(episode)?.watched).toBe(1200);
    expect(getRememberedLastTvEpisode(1399)?.episodeNumber).toBe(4);
    expect(
      window.localStorage.getItem(GUEST_PLAYBACK_LEDGER_STORAGE_KEY),
    ).toContain('"watched":1200');
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    "pagehide",
    "beforeunload",
    "freeze",
    "close-player",
    "unmount",
    "hidden",
  ])(
    "resumes the final timestamp after %s without mixing episodes",
    async (exit) => {
      const otherEpisode = { ...episode, episodeNumber: 5 };
      setPlaybackProgress(otherEpisode, { watched: 600, duration: 3600 });
      let currentTime = 1200;
      const first = renderHook(() => usePlaybackSession(episode));
      let detach: () => void = () => undefined;
      await act(async () => {
        detach = first.result.current.bindPagehideFlush(() => ({
          currentTime,
          duration: 3600,
        }));
        first.result.current.persist(currentTime, 3600);
        // The last position arrives inside the one-second save throttle.
        currentTime = 1200.75;
        if (exit === "close-player") flushPlaybackProgress();
        else if (exit === "unmount") detach();
        else if (exit === "hidden") {
          vi.spyOn(document, "visibilityState", "get").mockReturnValue(
            "hidden",
          );
          document.dispatchEvent(new Event("visibilitychange"));
        } else window.dispatchEvent(new Event(exit));
      });

      const snapshot = window.localStorage.getItem(
        GUEST_PLAYBACK_LEDGER_STORAGE_KEY,
      );
      expect(JSON.parse(snapshot!).progress["tv:1399:2:4"].watched).toBe(
        1200.75,
      );
      detach();
      first.unmount();
      resetGuestLedger();
      window.localStorage.setItem(GUEST_PLAYBACK_LEDGER_STORAGE_KEY, snapshot!);
      const resumed = renderHook(() => usePlaybackSession(episode));
      expect(resumed.result.current.resumeTime).toBe(1200.75);
      expect(getPlaybackProgress(otherEpisode)?.watched).toBe(600);
      resumed.unmount();
    },
  );
});
