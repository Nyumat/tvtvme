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

function mount(showDetails: TvShowDetails = details) {
  const client = new QueryClient({
    defaultOptions: { queries: { retryDelay: 0, gcTime: 0 } },
  });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <HeroTvEpisodePanel
        tvId="1399"
        details={showDetails}
        allSeasonDetails={{ 1: season }}
      />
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

describe("TMDB season picker labels", () => {
  it.each([
    ["Stranger Things", "Stranger Things 1", "Season 1", null],
    [
      "American Horror Story",
      "Murder House",
      "Season 1 Murder House",
      "Murder House",
    ],
    [
      "Avatar: The Last Airbender",
      "Book One: Water",
      "Season 1 Book One: Water",
      "Book One: Water",
    ],
    ["Game of Thrones", "Season 1", "Season 1", null],
    ["Black Mirror", "Season 1", "Season 1", null],
    ["Arcane", "Season 1", "Season 1", null],
  ])(
    "renders %s with a numbered primary label",
    async (name, seasonName, accessibleName, subtitle) => {
      route.pathname = "/tvshows/1399";
      mount({
        ...details,
        name,
        seasons: [{ ...details.seasons![0]!, name: seasonName }],
      });
      const button = await screen.findByRole("button", {
        name: accessibleName,
      });
      expect(button.firstElementChild).toHaveTextContent("Season 1");
      expect(button.children).toHaveLength(subtitle ? 2 : 1);
      if (subtitle) expect(button.lastElementChild).toHaveTextContent(subtitle);
      if (!subtitle && seasonName !== "Season 1")
        expect(screen.queryByText(seasonName)).toBeNull();
    },
  );
  it("keeps Stranger Things numbered when switching to season two", async () => {
    route.pathname = "/tvshows/1399";
    vi.mocked(fetchSeasonDetails).mockResolvedValue({
      ...season,
      season_number: 2,
    });
    mount({
      ...details,
      name: "Stranger Things",
      seasons: [
        { ...details.seasons![0]!, name: "Season 1" },
        {
          ...details.seasons![0]!,
          season_number: 2,
          name: "Stranger Things 2",
        },
      ],
    });
    fireEvent.click(await screen.findByRole("button", { name: "Season 2" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Season 2" })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
    expect(screen.queryByText("Stranger Things 2")).toBeNull();
  });
});
