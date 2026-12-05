import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ProgressiveDirectStreamCallbacks } from "@/lib/direct/progressive-streams";
import type { DirectStream } from "@tvtvme/playback";
const mocks = vi.hoisted(() => ({ subscribe: vi.fn(), close: vi.fn() }));
vi.mock("@/lib/direct/progressive-streams", () => ({
  subscribeProgressiveDirectStreams: mocks.subscribe,
}));
vi.mock("@/lib/direct/prefetch-playback", () => ({
  prefetchDirectPlayback: vi.fn(),
}));
vi.mock("@/lib/direct/prefetch-playback-player", () => ({
  prefetchDirectPlaybackPlayer: vi.fn(),
}));
import {
  prefetchDirectStreamDiscovery,
  subscribeDirectStreamDiscovery,
} from "@/lib/direct/stream-discovery-cache";
const stream: DirectStream = {
  name: "Example",
  resolution: "1080p",
  playback: "direct",
  browserPlayable: true,
  cached: true,
  hash: "example",
  url: "/api/media?test=1",
  size: 1000,
};
let callbacks: ProgressiveDirectStreamCallbacks;
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mocks.subscribe.mockImplementation((_request, listener) => {
    callbacks = listener;
    return mocks.close;
  });
});
afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
});
it("hands an in-flight prefetch to Play without a second discovery", () => {
  const request = { mediaType: "movie" as const, tmdbId: 101 };
  const release = prefetchDirectStreamDiscovery(request);
  release();
  expect(mocks.close).not.toHaveBeenCalled();
  const onDone = vi.fn();
  const stop = subscribeDirectStreamDiscovery(request, {
    onDone,
    onError: vi.fn(),
  });
  callbacks.onDone({ streams: [stream] });
  expect(mocks.subscribe).toHaveBeenCalledTimes(1);
  expect(onDone).toHaveBeenCalledWith({ streams: [stream] });
  stop();
});
it("replays completed results, then expires idle URLs", () => {
  const request = { mediaType: "movie" as const, tmdbId: 102 };
  const release = prefetchDirectStreamDiscovery(request);
  callbacks.onDone({ streams: [stream] });
  release();
  vi.advanceTimersByTime(1000);
  const onDone = vi.fn();
  const stop = subscribeDirectStreamDiscovery(request, {
    onDone,
    onError: vi.fn(),
  });
  expect(onDone).toHaveBeenCalledWith({ streams: [stream] });
  expect(mocks.subscribe).toHaveBeenCalledTimes(1);
  stop();
  vi.advanceTimersByTime(20_000);
  prefetchDirectStreamDiscovery(request)();
  expect(mocks.subscribe).toHaveBeenCalledTimes(2);
});
it("does not let an old subscriber release a fresh discovery", () => {
  const request = { mediaType: "movie" as const, tmdbId: 103 };
  const releaseOld = prefetchDirectStreamDiscovery(request);
  const stop = prefetchDirectStreamDiscovery({ ...request, fresh: true });
  releaseOld();
  vi.advanceTimersByTime(20_000);
  expect(mocks.close).toHaveBeenCalledTimes(1);
  stop();
});
it("bounds idle work across abandoned titles", () => {
  for (let tmdbId = 200; tmdbId < 206; tmdbId++) {
    prefetchDirectStreamDiscovery({ mediaType: "movie", tmdbId })();
  }
  expect(mocks.close).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(20_000);
  expect(mocks.close).toHaveBeenCalledTimes(6);
});
