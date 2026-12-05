import { describe, expect, it } from "vitest";

import { isBonusPlaybackName } from "./titleMatchHelpers";

describe("isBonusPlaybackName", () => {
  it("matches scene sample and trailer paths", () => {
    expect(
      isBonusPlaybackName(
        "Fantasia.2000.2000.1080p.BluRay.DDP.7.1.x264-TRB/Sample/sample.mp4",
      ),
    ).toBe(true);
    expect(isBonusPlaybackName("Movie.2020.1080p/Trailer/trailer.mp4")).toBe(
      true,
    );
    expect(isBonusPlaybackName("Frieren NCED 01.mkv")).toBe(true);
  });

  it("keeps feature files whose titles are not bonus tags", () => {
    expect(
      isBonusPlaybackName(
        "Fantasia.2000.2000.1080p.BluRay.DDP.7.1.x264-j3rico.mkv",
      ),
    ).toBe(false);
    expect(isBonusPlaybackName("Piranha.3D.2010.1080p.BluRay.x264.mkv")).toBe(
      false,
    );
    expect(
      isBonusPlaybackName(
        "Trailer.Park.Boys.The.Movie.2006.1080p.BluRay.x264.mkv",
      ),
    ).toBe(false);
    expect(isBonusPlaybackName("Movie.2020.1080p.SAMPLE.mkv")).toBe(true);
  });
});
