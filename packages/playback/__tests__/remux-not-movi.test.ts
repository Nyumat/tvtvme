import { describe, expect, it } from "vitest";

import { selectInitialEngine } from "../src/playback";
import type { DirectStream } from "../src/types";

describe("remux engine selection", () => {
  it("does not select Movi for a BluRay remux without a fallback", () => {
    const stream: DirectStream = {
      name: "Movie.2010.1080p.BluRay.REMUX.mkv",
      resolution: "1080p",
      size: 20_000_000_000,
      url: "/api/direct/media?u=https%3A%2F%2Fexample.com%2Ffile",
      playback: "extended",
      cached: true,
      hash: "abc",
    };
    expect(selectInitialEngine(stream)).not.toBe("movi");
  });
});
