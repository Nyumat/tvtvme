import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type YouTubeWindow = {
  YT?: { Player: ReturnType<typeof vi.fn> };
  onYouTubeIframeAPIReady?: () => void;
};
const win = window as unknown as YouTubeWindow;

describe("YouTube API loading recovery", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    delete win.YT;
    delete win.onYouTubeIframeAPIReady;
    document.head.innerHTML = "";
  });
  afterEach(() => {
    vi.useRealTimers();
    delete win.YT;
    delete win.onYouTubeIframeAPIReady;
    document.head.innerHTML = "";
  });

  it("retries with a fresh script after a CDN error", async () => {
    const { loadYouTubeIframeApi } = await import("@/lib/youtube/iframe-api");
    const first = loadYouTubeIframeApi();
    const oldScript = document.querySelector("script");
    oldScript?.dispatchEvent(new Event("error"));
    await expect(first).resolves.toBeNull();

    const retry = loadYouTubeIframeApi();
    expect(document.querySelector("script")).not.toBe(oldScript);
    win.YT = { Player: vi.fn() };
    win.onYouTubeIframeAPIReady?.();
    await expect(retry).resolves.toBe(win.YT);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("releases a stalled shared script and allows recovery", async () => {
    const sharedScript = document.createElement("script");
    sharedScript.src = "https://www.youtube.com/iframe_api";
    document.head.appendChild(sharedScript);
    const previousReady = vi.fn();
    win.onYouTubeIframeAPIReady = previousReady;
    const { loadYouTubeIframeApi } = await import("@/lib/youtube/iframe-api");

    const first = loadYouTubeIframeApi();
    expect(loadYouTubeIframeApi()).toBe(first);
    await vi.advanceTimersByTimeAsync(15_000);
    await expect(first).resolves.toBeNull();
    expect(sharedScript.isConnected).toBe(false);
    expect(win.onYouTubeIframeAPIReady).toBe(previousReady);

    const retry = loadYouTubeIframeApi();
    win.YT = { Player: vi.fn() };
    win.onYouTubeIframeAPIReady?.();
    await expect(retry).resolves.toBe(win.YT);
    expect(previousReady).toHaveBeenCalledTimes(1);
  });
});
