import { describe, expect, it } from "vitest";

import {
  buildIntroDbMediaUrl,
  parseIntroDbSegments,
  THE_INTRO_DB_MEDIA_ENDPOINT,
} from "@/lib/playback/introdb";

describe("TheIntroDB v4 integration", () => {
  it("uses the v4 media endpoint", () => {
    expect(THE_INTRO_DB_MEDIA_ENDPOINT).toBe(
      "https://api.theintrodb.org/v4/media",
    );
  });

  it("builds upstream URLs with tmdb_id query params", () => {
    const url = buildIntroDbMediaUrl(
      { mediaType: "tv", contentId: 1399, seasonNumber: 1, episodeNumber: 1 },
      3600,
    );

    expect(url).toContain("api.theintrodb.org/v4/media");
    expect(url).toContain("tmdb_id=1399");
    expect(url).toContain("season=1");
    expect(url).toContain("episode=1");
    expect(url).toContain("duration_ms=3600000");
  });

  it("parses v4 media responses keyed by tvdb_id", () => {
    const segments = parseIntroDbSegments(
      {
        tvdb_id: 81189,
        type: "tv",
        season: 1,
        episode: 1,
        intro: [{ start_ms: 0, end_ms: 90_000 }],
      },
      { mediaType: "tv", contentId: 1399, seasonNumber: 1, episodeNumber: 1 },
      3600,
    );

    expect(segments).toHaveLength(1);
    expect(segments?.[0]?.type).toBe("intro");
    expect(segments?.[0]?.startSeconds).toBe(0);
    expect(segments?.[0]?.endSeconds).toBe(90);
  });
});
