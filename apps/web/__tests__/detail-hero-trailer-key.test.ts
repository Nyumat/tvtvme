import { describe, expect, it } from "vitest";

import { resolveHeroTrailerPlaybackKey } from "@/lib/detail-hero-trailer";

describe("resolveHeroTrailerPlaybackKey", () => {
  it("plays the selected trailer when a primary key also exists", () => {
    expect(resolveHeroTrailerPlaybackKey("next-id", "primary-id")).toBe(
      "next-id",
    );
  });

  it("falls back to the primary key before a row is selected", () => {
    expect(resolveHeroTrailerPlaybackKey(undefined, "primary-id")).toBe(
      "primary-id",
    );
  });

  it("returns undefined when neither key exists", () => {
    expect(resolveHeroTrailerPlaybackKey(undefined, undefined)).toBeUndefined();
  });
});
