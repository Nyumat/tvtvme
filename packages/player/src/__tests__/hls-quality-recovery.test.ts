import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { FakeHls } = vi.hoisted(() => {
  class FakeHls {
    static instances: FakeHls[] = [];
    static isSupported = () => true;
    static Events = {
      MEDIA_ATTACHED: "mediaAttached",
      MANIFEST_PARSED: "manifestParsed",
      LEVEL_SWITCHED: "levelSwitched",
      SUBTITLE_TRACKS_UPDATED: "subtitleTracksUpdated",
      AUDIO_TRACKS_UPDATED: "audioTracksUpdated",
      AUDIO_TRACK_SWITCHED: "audioTrackSwitched",
      SUBTITLE_TRACK_SWITCH: "subtitleTrackSwitch",
      FRAG_LOADED: "fragLoaded",
      ERROR: "error",
    };
    static ErrorTypes = {
      NETWORK_ERROR: "networkError",
      MEDIA_ERROR: "mediaError",
    };

    levels = [360, 720, 1080].map((height, index) => ({
      height,
      width: (height * 16) / 9,
      bitrate: (index + 1) * 1_000_000,
      videoCodec: "avc1",
      frameRate: 24,
    }));
    audioTracks = [];
    subtitleTracks = [];
    manualLevel = -1;
    playingLevel = 2;
    loadLevel = 2;
    autoLevelCapping = -1;
    nextAutoLevel = -1;
    currentLevelWrites: number[] = [];
    nextLevelWrites: number[] = [];
    startLoad = vi.fn();
    stopLoad = vi.fn();
    recoverMediaError = vi.fn();
    destroy = vi.fn();
    attachMedia = vi.fn();
    loadSource = vi.fn();
    private handlers = new Map<
      string,
      ((event: string, data: object) => void)[]
    >();

    constructor(
      public config: {
        fragLoadingTimeOut?: number;
        fragLoadingMaxRetry?: number;
      },
    ) {
      FakeHls.instances.push(this);
    }
    get autoLevelEnabled() {
      return this.manualLevel === -1;
    }
    get currentLevel() {
      return this.playingLevel;
    }
    set currentLevel(level: number) {
      this.currentLevelWrites.push(level);
      this.manualLevel = level;
    }
    set nextLevel(level: number) {
      this.nextLevelWrites.push(level);
      this.manualLevel = level;
    }
    on(event: string, handler: (event: string, data: object) => void) {
      const handlers = this.handlers.get(event) ?? [];
      handlers.push(handler);
      this.handlers.set(event, handlers);
    }
    fire(event: string, data: object = {}) {
      for (const handler of this.handlers.get(event) ?? [])
        handler(event, data);
    }
  }
  return { FakeHls };
});

vi.mock("hls.js", () => ({ default: FakeHls }));

import { HLSPlayerWrapper } from "../render/HLSPlayerWrapper";

class FakeVideo extends EventTarget {
  style = { display: "", width: "", height: "", objectFit: "" };
  currentTime = 10;
  readyState = 2;
  seeking = false;
  paused = false;
  load = vi.fn();
  removeAttribute = vi.fn();
  canPlayType = () => "";
}

const players: HLSPlayerWrapper[] = [];
const stall = {
  fatal: false,
  details: "bufferStalledError",
  frag: { level: 2 },
};
const networkError = {
  fatal: true,
  type: "networkError",
  details: "fragLoadError",
  frag: { level: 2 },
};
const mediaError = {
  fatal: true,
  type: "mediaError",
  details: "bufferAppendError",
  frag: { level: 2 },
};

function createPlayer() {
  const video = new FakeVideo();
  vi.stubGlobal("document", { createElement: () => video });
  const player = new HLSPlayerWrapper({
    presentation: "native",
    source: { type: "url", url: "https://example.test/master.m3u8" },
  });
  players.push(player);
  const errors = vi.fn();
  player.on("error", errors);
  const loading = player.load();
  const hls = FakeHls.instances.at(-1)!;
  return { player, video, hls, errors, loading };
}

async function loadPlayer() {
  const context = createPlayer();
  context.hls.fire(FakeHls.Events.MANIFEST_PARSED, {
    levels: context.hls.levels,
  });
  await context.loading;
  return context;
}

describe("HLS adaptive quality and bounded recovery", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-25T12:00:00Z"));
    vi.stubGlobal("navigator", { userAgent: "Chrome" });
    FakeHls.instances = [];
  });

  afterEach(() => {
    for (const player of players.splice(0)) player.destroy();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("starts on the highest rendition instead of Auto", async () => {
    const { player, hls } = await loadPlayer();
    expect(player.trackManager.getActiveVideoTrack()?.id).toBe(2);
    expect(hls.autoLevelEnabled).toBe(false);
    expect(hls.currentLevelWrites).toEqual([2]);
    expect(hls.autoLevelCapping).toBe(-1);
  });

  it("retains manual locks, uses smooth switches while playing, and returns to uncapped Auto", async () => {
    const { player, video, hls } = await loadPlayer();
    player.selectVideoTrack(2);
    expect(hls.currentLevelWrites).toEqual([2]);
    video.dispatchEvent(new Event("play"));
    player.selectVideoTrack(1);
    expect(hls.nextLevelWrites).toEqual([1]);
    hls.fire(FakeHls.Events.MANIFEST_PARSED, { levels: hls.levels });
    expect(player.trackManager.getActiveVideoTrack()?.id).toBe(1);
    expect(hls.manualLevel).toBe(1);

    vi.advanceTimersByTime(5_001);
    hls.fire(FakeHls.Events.ERROR, stall);
    expect(hls.autoLevelCapping).toBe(-1);
    expect(hls.manualLevel).toBe(1);

    hls.autoLevelCapping = 0;
    player.selectVideoTrack(-1);
    expect(hls.autoLevelEnabled).toBe(true);
    expect(hls.autoLevelCapping).toBe(-1);
  });

  it("reloads a stalled highest rendition without dropping quality", async () => {
    const { player, hls, errors } = await loadPlayer();
    hls.fire(FakeHls.Events.ERROR, stall);
    expect(hls.startLoad).not.toHaveBeenCalled();
    vi.advanceTimersByTime(5_001);
    hls.fire(FakeHls.Events.ERROR, stall);
    hls.fire(FakeHls.Events.ERROR, stall);
    expect(hls.startLoad).toHaveBeenCalledExactlyOnceWith(10);
    expect(hls.stopLoad).toHaveBeenCalledOnce();
    expect(hls.autoLevelCapping).toBe(-1);
    expect(hls.nextAutoLevel).toBe(-1);
    expect(hls.autoLevelEnabled).toBe(false);
    expect(player.trackManager.getActiveVideoTrack()?.id).toBe(2);
    expect(errors).not.toHaveBeenCalled();
  });

  it("reports exhaustion after three watchdog recoveries even when hls.js emits no further errors", async () => {
    const { player, video, hls, errors } = await loadPlayer();
    video.dispatchEvent(new Event("waiting"));
    vi.advanceTimersByTime(32_000);
    expect(hls.startLoad).toHaveBeenCalledTimes(3);
    expect(hls.autoLevelCapping).toBe(-1);
    expect(hls.autoLevelEnabled).toBe(false);
    expect(errors).toHaveBeenCalledOnce();
    expect(player.getState()).toBe("error");
    vi.advanceTimersByTime(60_000);
    expect(errors).toHaveBeenCalledOnce();
  });

  it("keeps repeated stall recovery bounded when fragments continue to download", async () => {
    const { hls, errors } = await loadPlayer();
    vi.advanceTimersByTime(5_001);
    for (let index = 0; index < 4; index++) {
      hls.fire(FakeHls.Events.ERROR, stall);
      hls.fire(FakeHls.Events.FRAG_LOADED);
      vi.advanceTimersByTime(2_001);
    }
    expect(hls.startLoad).toHaveBeenCalledTimes(3);
    expect(errors).toHaveBeenCalledOnce();
  });

  it("cancels the stall watchdog when playback resumes", async () => {
    const { video, hls, errors } = await loadPlayer();
    video.dispatchEvent(new Event("waiting"));
    vi.advanceTimersByTime(8_000);
    video.dispatchEvent(new Event("playing"));
    video.currentTime = 12;
    video.dispatchEvent(new Event("timeupdate"));
    vi.advanceTimersByTime(60_000);
    expect(hls.startLoad).toHaveBeenCalledOnce();
    expect(errors).not.toHaveBeenCalled();
  });

  it.each([
    ["network", networkError, 3],
    ["media", mediaError, 2],
  ] as const)(
    "does not replenish the %s budget just because more bytes arrive",
    async (_kind, error, retries) => {
      const { player, hls, errors } = await loadPlayer();
      for (let index = 0; index <= retries; index++) {
        hls.fire(FakeHls.Events.ERROR, error);
        hls.fire(FakeHls.Events.FRAG_LOADED);
      }
      expect(errors).toHaveBeenCalledOnce();
      expect(player.getState()).toBe("error");
      expect(
        error.type === "networkError" ? hls.startLoad : hls.recoverMediaError,
      ).toHaveBeenCalledTimes(retries);
      expect(hls.autoLevelEnabled).toBe(false);
    },
  );

  it("replenishes recovery after real playback progress", async () => {
    const { video, hls, errors } = await loadPlayer();
    for (let index = 0; index < 3; index++)
      hls.fire(FakeHls.Events.ERROR, networkError);
    video.currentTime = 12;
    video.dispatchEvent(new Event("timeupdate"));
    hls.fire(FakeHls.Events.ERROR, networkError);
    expect(hls.startLoad).toHaveBeenCalledTimes(4);
    expect(errors).not.toHaveBeenCalled();
  });

  it("does not treat seek movement without decoded data as successful recovery", async () => {
    const { video, hls, errors } = await loadPlayer();
    for (let index = 0; index < 3; index++)
      hls.fire(FakeHls.Events.ERROR, networkError);
    video.currentTime = 100;
    video.readyState = 1;
    video.seeking = true;
    video.dispatchEvent(new Event("timeupdate"));
    hls.fire(FakeHls.Events.ERROR, networkError);
    expect(errors).toHaveBeenCalledOnce();
  });

  it("does not replenish budgets from a completed seek alone", async () => {
    const { video, hls, errors } = await loadPlayer();
    for (let index = 0; index < 3; index++)
      hls.fire(FakeHls.Events.ERROR, networkError);
    video.seeking = true;
    video.dispatchEvent(new Event("seeking"));
    video.currentTime = 100;
    video.seeking = false;
    video.dispatchEvent(new Event("seeked"));
    video.dispatchEvent(new Event("timeupdate"));
    hls.fire(FakeHls.Events.ERROR, networkError);
    expect(errors).toHaveBeenCalledOnce();
  });

  it("rejects an initial forbidden manifest without emitting a runtime error", async () => {
    const { loading, hls, errors } = createPlayer();
    hls.fire(FakeHls.Events.ERROR, {
      ...networkError,
      details: "manifestLoadError",
      response: { code: 403 },
    });
    await expect(loading).rejects.toThrow("HTTP 403");
    expect(errors).not.toHaveBeenCalled();
    expect(hls.startLoad).not.toHaveBeenCalled();
  });

  it("cancels pending watchdog recovery on teardown", async () => {
    const { player, video, hls, errors } = await loadPlayer();
    video.dispatchEvent(new Event("waiting"));
    player.destroy();
    vi.advanceTimersByTime(60_000);
    expect(hls.startLoad).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });
});
