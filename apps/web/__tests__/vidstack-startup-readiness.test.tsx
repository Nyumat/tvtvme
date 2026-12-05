import React from "react";
import { render, cleanup, act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VidstackScrapeEngine } from "@/components/media/engines/vidstack-scrape-engine";

const pending = vi.hoisted(() => ({
  video: null as HTMLVideoElement | null,
  resumeTime: 0,
}));
vi.mock("@vidstack/react", async () => {
  const React = await import("react");
  const Empty = () => null;
  return {
    getTimeRangesEnd: () => 0,
    isDASHProvider: () => false,
    isHLSProvider: () => false,
    isVideoProvider: () => false,
    MediaPlayer: React.forwardRef(
      (
        {
          children,
          className,
        }: { children: React.ReactNode; className?: string },
        ref,
      ) => {
        React.useImperativeHandle(
          ref,
          () => ({
            provider: { video: pending.video },
            paused: true,
            currentTime: 0,
            duration: 3600,
            remoteControl: { seek: vi.fn() },
            play: () =>
              new Promise<void>(() => {
                /* Simulate an unsettled native play request. */
              }),
          }),
          [],
        );
        return <div className={className}>{children}</div>;
      },
    ),
    MediaProvider: ({ children }: { children: React.ReactNode }) => (
      <div>{children}</div>
    ),
    MediaAnnouncer: Empty,
    Poster: Empty,
    Track: Empty,
  };
});
vi.mock("@/components/media/ambient-glow-layer", () => ({
  AmbientGlowLayer: () => null,
}));
vi.mock("@/components/media/player-surface", () => ({
  PlayerSurface: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock("@/components/media/scrape-video-layout", () => ({
  ScrapeVideoLayout: () => null,
}));
vi.mock("@/components/media/controls/introdb-segment-control", () => ({
  VidstackIntroDbSegmentControl: () => null,
}));
vi.mock("@/components/media/controls/scrape-subtitle-offset-controls", () => ({
  useSubtitleOffsetKeyboardShortcuts: vi.fn(),
}));
vi.mock("@/hooks/use-introdb-segments", () => ({
  useIntroDbSegments: () => ({ segments: [] }),
}));
vi.mock("@/hooks/use-dedupe-vidstack-text-tracks", () => ({
  useDedupeVidstackTextTracks: vi.fn(),
}));
vi.mock("@/hooks/use-playback-progress", () => ({
  usePlaybackProgress: () => ({
    resumeTime: pending.resumeTime,
    persist: vi.fn(),
    persistImmediate: vi.fn(),
  }),
}));
vi.mock("@/hooks/use-playback-track-preferences", () => ({
  usePlaybackTrackPreferences: vi.fn(),
}));
vi.mock("@/hooks/use-subtitle-appearance", () => ({
  useSubtitleAppearance: () => ({
    appearance: {},
    setAppearance: vi.fn(),
    resetAppearance: vi.fn(),
  }),
}));
vi.mock("@/hooks/use-vidstack-subtitle-offset", () => ({
  useVidstackSubtitleOffset: () => ({
    hasTracks: false,
    offsetSeconds: 0,
    setOffsetSeconds: vi.fn(),
  }),
}));
vi.mock("@/lib/stores/app-settings-store", () => ({
  useAppSettingsStore: (
    select: (state: {
      playbackQuality: string;
      playbackEnglishSubtitles: boolean;
    }) => unknown,
  ) => select({ playbackQuality: "1080p", playbackEnglishSubtitles: false }),
}));

afterEach(() => {
  cleanup();
  pending.resumeTime = 0;
  vi.useRealTimers();
});
describe("Vidstack startup media readiness", () => {
  it("does not report a pending play request as decoded media", () => {
    const video = document.createElement("video");
    Object.defineProperties(video, {
      paused: { value: false },
      readyState: { value: 0 },
      currentTime: { value: 0, writable: true },
      videoWidth: { value: 0 },
      videoHeight: { value: 0 },
    });
    pending.video = video;
    const onMediaReady = vi.fn();
    render(
      <VidstackScrapeEngine
        manifest={{
          id: "proof",
          origin: "scrape",
          url: "/proof.m3u8",
          kind: "hls",
          providerId: "proof",
          providerLabel: "Proof",
          subtitles: [],
        }}
        title="Proof"
        progressKey={{ contentId: 550, mediaType: "movie" }}
        onMediaReady={onMediaReady}
      />,
    );
    expect(video.readyState).toBe(0);
    expect(video.videoWidth).toBe(0);
    expect(video.currentTime).toBe(0);
    expect(onMediaReady).not.toHaveBeenCalled();
  });
  it("does not report ready when the resume grace expires without media", () => {
    vi.useFakeTimers();
    pending.resumeTime = 1200;
    const video = document.createElement("video");
    Object.defineProperties(video, {
      paused: { value: true },
      readyState: { value: 0 },
      currentTime: { value: 0, writable: true },
      videoWidth: { value: 0 },
      videoHeight: { value: 0 },
    });
    pending.video = video;
    const onMediaReady = vi.fn();
    const view = render(
      <VidstackScrapeEngine
        manifest={{
          id: "resume-proof",
          origin: "scrape",
          url: "/resume-proof.m3u8",
          kind: "hls",
          providerId: "proof",
          providerLabel: "Proof",
          subtitles: [],
        }}
        title="Proof"
        progressKey={{ contentId: 551, mediaType: "movie" }}
        onMediaReady={onMediaReady}
      />,
    );
    expect(onMediaReady).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(8000));
    expect(video.readyState).toBe(0);
    expect(video.videoWidth).toBe(0);
    expect(onMediaReady).not.toHaveBeenCalled();
    view.unmount();
  });
  it("still releases a resume hold when decoded video data exists", () => {
    vi.useFakeTimers();
    pending.resumeTime = 1200;
    const video = document.createElement("video");
    Object.defineProperties(video, {
      paused: { value: true },
      readyState: { value: 2 },
      currentTime: { value: 0, writable: true },
      videoWidth: { value: 1920 },
      videoHeight: { value: 1080 },
    });
    pending.video = video;
    const onMediaReady = vi.fn();
    render(
      <VidstackScrapeEngine
        manifest={{
          id: "ready-resume",
          origin: "scrape",
          url: "/ready-resume.m3u8",
          kind: "hls",
          providerId: "proof",
          providerLabel: "Proof",
          subtitles: [],
        }}
        title="Proof"
        progressKey={{ contentId: 552, mediaType: "movie" }}
        autoPlay={false}
        onMediaReady={onMediaReady}
      />,
    );
    expect(onMediaReady).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(8000));
    expect(onMediaReady).toHaveBeenCalledWith(true);
  });
});
