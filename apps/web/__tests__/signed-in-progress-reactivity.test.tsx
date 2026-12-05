import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { usePlaybackProgress } from "@/hooks/use-playback-progress";
import { usePlaybackProgressRevision } from "@/hooks/use-playback-progress-revision";
import {
  beginSignedInLedgerHydration,
  clearSignedInLedger,
  resetGuestLedger,
  setSignedInLedger,
} from "@/lib/playback/progress-ledger-facade";
import { setPlaybackProgress } from "@/lib/playback/progress-storage";
import {
  useResumePlayback,
  type ResumeMedia,
} from "@/lib/playback/use-resume-playback";

const key = { mediaType: "movie" as const, contentId: 550 };
const saved = {
  ...key,
  storageKey: "movie:550::",
  watched: 1200,
  duration: 7200,
  updatedAt: 100,
};
const media = (): ResumeMedia => ({
  currentTime: 0,
  duration: 7200,
  readyState: 0,
  paused: true,
  buffered: { length: 0, end: () => 0 },
});

describe("signed-in progress reactivity and startup resume", () => {
  beforeEach(() => {
    clearSignedInLedger();
    resetGuestLedger();
  });

  it("publishes hydration and clearing to mounted React subscribers", () => {
    const hook = renderHook(() => ({
      progress: usePlaybackProgress(key),
      revision: usePlaybackProgressRevision(),
    }));
    const before = hook.result.current.revision;
    act(() => setSignedInLedger([saved]));
    expect(hook.result.current.progress.resumeTime).toBe(1200);
    expect(hook.result.current.revision).toBeGreaterThan(before);
    act(() => clearSignedInLedger());
    expect(hook.result.current.progress.resumeTime).toBe(0);
  });

  it("applies a server position that arrives before playback advances", () => {
    const video = media();
    const seekTo = vi.fn();
    const hook = renderHook(() => {
      const progress = usePlaybackProgress(key);
      return useResumePlayback({
        targetSeconds: progress.resumeTime,
        resetKey: "stream-a",
        getMedia: () => video,
        seekTo,
      });
    });
    act(() => setSignedInLedger([saved]));
    video.readyState = 2;
    video.paused = false;
    act(() => hook.result.current.sync(0));
    expect(seekTo).toHaveBeenCalledWith(1200);
    hook.unmount();
  });

  it("does not seek when hydration finishes after playback has advanced", () => {
    const video = media();
    const seekTo = vi.fn();
    const hook = renderHook(() => {
      const progress = usePlaybackProgress(key);
      return useResumePlayback({
        targetSeconds: progress.resumeTime,
        resetKey: "stream-a",
        getMedia: () => video,
        seekTo,
      });
    });
    video.readyState = 2;
    video.paused = false;
    video.currentTime = 7;
    act(() => hook.result.current.sync(7));
    act(() => setSignedInLedger([saved]));
    act(() => hook.result.current.sync(8));
    expect(seekTo).not.toHaveBeenCalled();
    hook.unmount();
  });

  it("never rearms the saved seek after a pause, local write, or manual rewind", () => {
    beginSignedInLedgerHydration("user-a");
    setSignedInLedger([saved]);
    const video = media();
    const seekTo = vi.fn();
    const hook = renderHook(() => {
      const progress = usePlaybackProgress(key);
      return useResumePlayback({
        targetSeconds: progress.resumeTime,
        resetKey: "stream-a",
        getMedia: () => video,
        seekTo,
      });
    });
    video.readyState = 2;
    video.paused = false;
    act(() => hook.result.current.sync(0));
    video.currentTime = 1201;
    act(() => hook.result.current.sync(1201));
    seekTo.mockClear();
    video.paused = true;
    video.currentTime = 25;
    act(() => setPlaybackProgress(key, { watched: 2400, duration: 7200 }));
    act(() => hook.result.current.sync(25));
    expect(seekTo).not.toHaveBeenCalled();
    expect(hook.result.current.holdRef.current).toBe(false);
    hook.unmount();
  });

  it("does not accept a newly arrived target even before the first sync if media is playing", () => {
    const video = media();
    const seekTo = vi.fn();
    const hook = renderHook(
      ({ target }) =>
        useResumePlayback({
          targetSeconds: target,
          resetKey: "stream-a",
          getMedia: () => video,
          seekTo,
        }),
      { initialProps: { target: 0 } },
    );
    video.readyState = 2;
    video.paused = false;
    video.currentTime = 5;
    hook.rerender({ target: 1200 });
    video.paused = true;
    hook.rerender({ target: 2400 });
    act(() => hook.result.current.sync(5));
    expect(seekTo).not.toHaveBeenCalled();
    hook.unmount();
  });

  it("continues a pending resume when decoded media arrives after the overlay grace", () => {
    vi.useFakeTimers();
    try {
      const video = media();
      const seekTo = vi.fn();
      const hook = renderHook(() =>
        useResumePlayback({
          targetSeconds: 1200,
          resetKey: "slow-stream",
          getMedia: () => video,
          seekTo,
        }),
      );
      act(() => vi.advanceTimersByTime(9000));
      expect(seekTo).not.toHaveBeenCalled();
      video.readyState = 2;
      video.paused = false;
      act(() => hook.result.current.sync(0));
      expect(seekTo).toHaveBeenCalledWith(1200);
      hook.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("retries the accepted target while the element is ahead of the player clock", () => {
    vi.useFakeTimers();
    try {
      const video = media();
      const seekTo = vi.fn();
      const hook = renderHook(() =>
        useResumePlayback({
          targetSeconds: 1200,
          resetKey: "clock-drift",
          getMedia: () => video,
          seekTo,
        }),
      );
      video.readyState = 2;
      video.paused = false;
      act(() => hook.result.current.sync(0));
      video.currentTime = 1200;
      act(() => hook.result.current.sync(0));
      act(() => vi.advanceTimersByTime(2100));
      act(() => hook.result.current.sync(0));
      expect(seekTo).toHaveBeenCalledTimes(2);
      hook.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
});
