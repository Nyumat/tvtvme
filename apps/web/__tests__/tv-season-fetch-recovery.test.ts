import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchSeasonDetailsForCatalog } from "@/components/tvshow/tvshow-api";

afterEach(() => vi.unstubAllGlobals());

describe("season query errors", () => {
  it("does not cache a server outage as null and recovers on the next fetch", async () => {
    const season = { season_number: 1, episodes: [{ id: 1 }] };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({ ok: true, json: async () => season });
    vi.stubGlobal("fetch", fetchMock);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const options = {
      queryKey: ["season-recovery"],
      queryFn: () => fetchSeasonDetailsForCatalog("1", 1, null),
      staleTime: 60_000,
    };
    await expect(client.fetchQuery(options)).rejects.toThrow("503");
    expect(client.getQueryData(options.queryKey)).toBeUndefined();
    await expect(client.fetchQuery(options)).resolves.toEqual(season);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    client.clear();
  });

  it("retains the not-found contract", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 404 }),
    );
    await expect(
      fetchSeasonDetailsForCatalog("1", 999, null),
    ).resolves.toBeNull();
  });
});
