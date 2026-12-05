import { describe, expect, it } from "vitest";

import {
  hasVideoPlaybackData,
  isDirectStartupReady,
  requestVideoPlay,
} from "@/lib/playback/media-ready";

const video = (readyState: number, width = 0, height = 0) =>
  ({ readyState, videoWidth: width, videoHeight: height }) as HTMLVideoElement;

describe("direct startup readiness", () => {
  it("does not treat an attached URL at readyState 0 as playback", () => {
    const attached = video(0);
    expect(hasVideoPlaybackData(attached)).toBe(false);
    expect(isDirectStartupReady(false, attached)).toBe(false);
    expect(isDirectStartupReady(false, null)).toBe(false);
  });

  it("is ready once a frame has decoded or playback was published", () => {
    expect(isDirectStartupReady(false, video(2, 1280, 720))).toBe(true);
    expect(isDirectStartupReady(true, video(0))).toBe(true);
  });

  it("survives a play() that throws instead of returning a promise", async () => {
    const element = {
      play: () => {
        throw new Error("not implemented");
      },
    } as unknown as HTMLVideoElement;
    await expect(requestVideoPlay(element)).resolves.toBeUndefined();
  });
});
