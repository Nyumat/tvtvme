import { describe, expect, it } from "vitest";

import { shouldPreferKitsuEpisodeTitle } from "@/lib/anime/episode-thumbnail-url";

describe("shouldPreferKitsuEpisodeTitle", () => {
  it("fills a placeholder from Kitsu", () => {
    expect(shouldPreferKitsuEpisodeTitle("Episode 1", "Hidden Inventory")).toBe(
      true,
    );
  });

  it("keeps a Kitsu title that names the same episode", () => {
    expect(
      shouldPreferKitsuEpisodeTitle(
        "To You, in 2000 Years: The Fall of Shiganshina (1)",
        "To You Two Thousand Years Later",
      ),
    ).toBe(true);
    expect(
      shouldPreferKitsuEpisodeTitle("The Blood Warfare", "THE BLOOD WARFARE"),
    ).toBe(true);
  });

  it("keeps the overview's title when Kitsu names a different special", () => {
    expect(
      shouldPreferKitsuEpisodeTitle(
        "Save! Rescue Training!",
        "Boku no Hero Academia: Training of the Dead",
      ),
    ).toBe(false);
  });
});
