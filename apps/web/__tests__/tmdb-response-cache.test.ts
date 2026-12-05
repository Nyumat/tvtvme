import { describe, expect, it, vi } from "vitest";

import { getCachedTmdbResponse } from "@/lib/server/tmdb-response-cache";

describe("getCachedTmdbResponse cacheResult", () => {
  it("returns failing values without caching or throwing", async () => {
    const load = vi.fn().mockResolvedValue(null);

    const value = await getCachedTmdbResponse<string | null>({
      cacheKey: "unit:miss",
      tags: [],
      revalidateSeconds: 60,
      cacheResult: (result) => result !== null,
      load,
    });

    expect(value).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("returns values that pass the predicate", async () => {
    const media = { id: 1 };
    const load = vi.fn().mockResolvedValue(media);

    const value = await getCachedTmdbResponse({
      cacheKey: "unit:hit",
      tags: [],
      revalidateSeconds: 60,
      cacheResult: (result: typeof media | null) => result !== null,
      load,
    });

    expect(value).toEqual(media);
  });

  it("propagates loader errors that are not cache misses", async () => {
    const load = vi.fn().mockRejectedValue(new Error("boom"));

    await expect(
      getCachedTmdbResponse({
        cacheKey: "unit:error",
        tags: [],
        revalidateSeconds: 60,
        cacheResult: () => true,
        load,
      }),
    ).rejects.toThrow("boom");
  });
});
