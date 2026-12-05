import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { SeasonDetails, TvShowDetails } from "@/lib/domain/typings";
import { queryKeys } from "@/lib/query-keys";
import { hydrateTvShowDetailQueries } from "@/lib/server/hydrate-tv-show-detail-queries";
import {
  getTvSeasonForQuery,
  getTvShowCreditsForQuery,
  getTvShowRecommendationsForQuery,
} from "@/lib/server/media-detail-tab-data";

vi.mock("@/lib/server/media-detail-tab-data", () => ({
  getTvSeasonForQuery: vi.fn(),
  getTvShowCreditsForQuery: vi.fn(async () => null),
  getTvShowRecommendationsForQuery: vi.fn(async () => null),
  getTvAllSeasonsForQuery: vi.fn(async () => ({})),
}));

const details = { id: 1399, name: "Show", seasons: [] } as TvShowDetails;

describe("hero query hydration", () => {
  it("seeds the hero without waiting for a cold season request", async () => {
    const client = new QueryClient();
    expect(
      await hydrateTvShowDetailQueries(client, "1399", details, "tvshows", {
        initialSeasonNumber: 1,
        fetchInitialSeason: false,
      }),
    ).toEqual({});
    expect(getTvSeasonForQuery).not.toHaveBeenCalled();
    expect(client.getQueryData(queryKeys.mediaAboveFold("tv", "1399"))).toEqual(
      details,
    );
    expect(client.getQueryData(queryKeys.tvDetails(1399))).toEqual(details);
    expect(getTvShowCreditsForQuery).not.toHaveBeenCalled();
    expect(getTvShowRecommendationsForQuery).not.toHaveBeenCalled();
  });

  it("reuses season data already bundled with the detail response", async () => {
    const client = new QueryClient();
    const season = {
      id: 1,
      season_number: 1,
      episodes: [],
    } as unknown as SeasonDetails;
    const result = await hydrateTvShowDetailQueries(
      client,
      "1399",
      {
        ...details,
        allSeasonDetails: { 1: season },
      },
      "tvshows",
      { initialSeasonNumber: 1, fetchInitialSeason: false },
    );
    expect(result).toEqual({ 1: season });
    expect(client.getQueryData(queryKeys.tvSeasonRoute("1399", 1))).toEqual(
      season,
    );
    expect(getTvSeasonForQuery).not.toHaveBeenCalled();
  });
});
