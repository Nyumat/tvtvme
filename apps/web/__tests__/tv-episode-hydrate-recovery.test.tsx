import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { useTvEpisodeHydrate } from "@/hooks/use-tv-episode-hydrate";
import { fetchSeasonDetailsForCatalog } from "@/components/tvshow/tvshow-api";
import { queryKeys } from "@/lib/query-keys";
import type { SeasonDetails } from "@/lib/domain/typings";

const { setSelectedEpisode } = vi.hoisted(() => ({
  setSelectedEpisode: vi.fn(),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/tvshows/998201" }));
vi.mock("@/components/tvshow/tvshow-api", () => ({
  fetchSeasonDetailsForCatalog: vi.fn(),
}));
vi.mock("@/hooks/use-local-tv-watch-coords", () => ({
  useLocalTvWatchCoords: () => ({ seasonNumber: 1, episodeNumber: 1 }),
}));
vi.mock("@/lib/stores/episode-store", () => {
  const getState = () => ({
    selectedEpisode: null,
    tvShowId: null,
    seasonNumber: null,
    setSelectedEpisode,
  });
  return { useEpisodeStore: Object.assign(getState, { getState }) };
});

describe("resume season recovery", () => {
  it("retries after an empty failure instead of keeping null fresh", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    vi.mocked(fetchSeasonDetailsForCatalog)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        season_number: 1,
        episodes: [{ id: 1, episode_number: 1 }],
      } as SeasonDetails);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const first = renderHook(
      () => useTvEpisodeHydrate({ mediaId: 998201, mediaType: "tv" }),
      { wrapper },
    );
    const key = queryKeys.tvSeasonRoute("998201", 1);
    await waitFor(() =>
      expect(client.getQueryState(key)?.status).toBe("error"),
    );
    expect(client.getQueryData(key)).toBeUndefined();
    expect(setSelectedEpisode).not.toHaveBeenCalled();
    first.unmount();
    const recovered = renderHook(
      () => useTvEpisodeHydrate({ mediaId: 998201, mediaType: "tv" }),
      { wrapper },
    );
    await waitFor(() => expect(setSelectedEpisode).toHaveBeenCalled());
    expect(fetchSeasonDetailsForCatalog).toHaveBeenCalledTimes(2);
    recovered.unmount();
    client.clear();
  });
});
