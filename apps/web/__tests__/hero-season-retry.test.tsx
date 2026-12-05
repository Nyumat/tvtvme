import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HeroTvEpisodePanel } from "@/components/hero/hero-tv-episode-panel";
import { fetchSeasonDetails } from "@/components/tvshow/tvshow-api";
import type { SeasonDetails, TvShowDetails } from "@/lib/domain/typings";

const route = vi.hoisted(() => ({ pathname: "/tvshows/1399" }));
vi.mock("next/navigation", () => ({
  usePathname: () => route.pathname,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock("@/hooks/use-is-hydrated", () => ({ useIsHydrated: () => true }));
vi.mock("@/hooks/use-local-tv-watch-coords", () => ({
  useLocalTvWatchCoords: () => null,
}));
vi.mock("@/components/tvshow/tvshow-api", () => ({
  fetchSeasonDetails: vi.fn(),
}));
vi.mock("@/lib/media-detail-tab-client", () => ({
  fetchTvAllSeasonsClient: async () => ({}),
}));
vi.mock("@/lib/stores/episode-store", () => {
  const state = {
    selectedEpisode: null,
    seasonNumber: null,
    tvShowId: null,
    defaultAnilistId: null,
    defaultIsAdultAnime: false,
    setSelectedEpisode: vi.fn(),
    setDefaultAnilistId: vi.fn(),
  };
  return { useEpisodeStore: () => state };
});

const clients: QueryClient[] = [];
const details = {
  id: 1399,
  name: "Example show",
  seasons: [{ season_number: 1, name: "Season 1", episode_count: 1 }],
} as TvShowDetails;
const season: SeasonDetails = {
  id: 1,
  name: "Season 1",
  overview: "",
  season_number: 1,
  episodes: [
    {
      id: 100,
      name: "Recovered episode",
      episode_number: 1,
      overview: "",
      air_date: "2026-01-01",
      still_path: null,
      runtime: 24,
    },
  ],
};

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retryDelay: 0, gcTime: 0 } },
  });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <HeroTvEpisodePanel tvId="1399" details={details} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.mocked(fetchSeasonDetails).mockReset();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({})));
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  vi.unstubAllGlobals();
});

describe("season recovery", () => {
  it.each(["/tvshows/1399", "/anime/1399"])(
    "retries the selected season in place on %s",
    async (pathname) => {
      route.pathname = pathname;
      vi.mocked(fetchSeasonDetails).mockResolvedValue(null);
      mount();
      const retry = await screen.findByRole("button", { name: "Retry" });
      expect(screen.getByRole("navigation", { name: "Seasons" })).toBeVisible();
      vi.mocked(fetchSeasonDetails).mockResolvedValue(season);
      fireEvent.click(retry);
      expect(
        await screen.findByRole("button", { name: "Play Recovered episode" }),
      ).toBeVisible();
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
      expect(vi.mocked(fetchSeasonDetails).mock.lastCall).toEqual(["1399", 1]);
    },
  );

  it("shows a valid empty season without a retry error", async () => {
    route.pathname = "/tvshows/1399";
    vi.mocked(fetchSeasonDetails).mockResolvedValue({
      ...season,
      episodes: [],
    });
    mount();
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "No episodes for this season.",
      ),
    );
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(fetchSeasonDetails).toHaveBeenCalledTimes(1);
  });
});
