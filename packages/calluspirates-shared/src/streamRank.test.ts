import { describe, expect, it } from "vitest";

import { isForeignOnlyReleaseName } from "./streamRank";

describe("isForeignOnlyReleaseName", () => {
  it("does not treat a title language word as a foreign release", () => {
    expect(
      isForeignOnlyReleaseName(
        "The.French.Connection.1971.1080p.BluRay.x264",
      ),
    ).toBe(false);
  });

  it("counts a language tag next to a release tag", () => {
    expect(isForeignOnlyReleaseName("Movie.FRENCH.1080p")).toBe(true);
    expect(isForeignOnlyReleaseName("Movie.FRENCH.2024.1080p")).toBe(true);
    expect(isForeignOnlyReleaseName("Movie.FRENCH.AMZN.WEB-DL.1080p")).toBe(true);
    expect(isForeignOnlyReleaseName("Show.S01E01.ITA.1080p")).toBe(true);
  });
});
