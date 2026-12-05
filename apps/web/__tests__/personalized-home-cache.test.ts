import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PERSONALIZED_HOME_CACHE_TTL_MS } from "@/lib/server/home-personalized";
import {
  fetchPersonalizedHome,
  prewarmPersonalizedHome,
} from "@/lib/personalization/personalized-home-client";
import { queryKeys } from "@/lib/query-keys";

describe("personalized home caching", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("uses a multi-minute server cache TTL", () => {
    expect(PERSONALIZED_HOME_CACHE_TTL_MS).toBeGreaterThanOrEqual(2 * 60_000);
    expect(PERSONALIZED_HOME_CACHE_TTL_MS).toBeLessThanOrEqual(5 * 60_000);
  });

  it("prewarm prefetches via the shared personalized home query key", async () => {
    const wire = {
      recentlyWatched: [],
      upNext: [],
      becauseYouWatched: null,
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify(wire)));

    const queryClient = new QueryClient();
    prewarmPersonalizedHome(queryClient);

    await queryClient.ensureQueryData({
      queryKey: queryKeys.personalizedHome(),
      queryFn: fetchPersonalizedHome,
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/home/personalized",
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
