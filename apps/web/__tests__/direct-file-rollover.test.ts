import { describe, expect, it } from "vitest";

import {
  directFilePlaybackMode,
  directPlaybackFileQueue,
} from "@/lib/direct/next-direct-file";

describe("directPlaybackFileQueue", () => {
  it("keeps the winning file and appends the other Direct files", () => {
    expect(
      directPlaybackFileQueue(
        "http://localhost:8788/api/media?file=uhd",
        "http://localhost:8788/api/transcode/playlist?file=uhd",
        [
          {
            url: "http://localhost:8788/api/transcode/playlist?file=uhd",
          },
          {
            url: "http://localhost:8788/api/transcode/playlist?file=encode",
          },
          {
            url: "http://localhost:8788/api/media?file=smaller",
          },
        ],
      ),
    ).toEqual([
      "http://localhost:8788/api/media?file=uhd",
      "http://localhost:8788/api/transcode/playlist?file=encode",
      "http://localhost:8788/api/media?file=smaller",
    ]);
  });

  it("returns only the winning file when the other qualities are its transcode", () => {
    const transcode = "http://localhost:8788/api/transcode/playlist?file=uhd";
    expect(
      directPlaybackFileQueue(
        "http://localhost:8788/api/media?file=uhd",
        transcode,
        [{ url: transcode }],
      ),
    ).toEqual(["http://localhost:8788/api/media?file=uhd"]);
  });
});

describe("directFilePlaybackMode", () => {
  it("plays a later transcode URL as HLS", () => {
    expect(
      directFilePlaybackMode(
        "http://localhost:8788/api/transcode/playlist?file=encode",
        "extended",
        false,
      ),
    ).toBe("hls");
  });

  it("keeps the winning file's playback mode", () => {
    expect(
      directFilePlaybackMode(
        "http://localhost:8788/api/media?file=uhd",
        "extended",
        true,
      ),
    ).toBe("extended");
  });
});
