import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SearchDialogEmpty } from "@/components/search/search-dialog-empty";
import {
  RECENT_SEARCHES_STORAGE_KEY,
  useSearchRecents,
} from "@/hooks/use-search-recents";
import type { CanonicalMediaCard } from "@/lib/domain/typings";

const trendingState = vi.hoisted(() => ({
  trending: [] as CanonicalMediaCard[],
  isLoading: false,
  isError: false,
}));

vi.mock("@/hooks/use-search-prompts", () => ({
  useSearchPrompts: () => trendingState,
}));

vi.mock("@/components/search/search-result-row", () => ({
  SearchResultRow: ({ item }: { item: CanonicalMediaCard }) => (
    <div data-testid="trending-card">{item.title}</div>
  ),
}));

const trendingCard = (id: number, title: string): CanonicalMediaCard =>
  ({
    id,
    media_type: "movie",
    title,
    poster_path: `/poster-${id}.jpg`,
    backdrop_path: null,
    vote_average: 8,
    release_date: "2024-01-01",
    year: "2024",
    genre_ids: [],
    href: `/movies/${id}`,
  }) as CanonicalMediaCard;

function renderEmptyState(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

describe("SearchDialogEmpty", () => {
  beforeEach(() => {
    trendingState.trending = [];
    trendingState.isLoading = false;
  });

  afterEach(() => {
    cleanup();
  });

  it("shows trending titles as cards instead of a blank void when there are no recents", () => {
    trendingState.trending = [
      trendingCard(1, "Dune"),
      trendingCard(2, "Shogun"),
    ];

    renderEmptyState(
      <SearchDialogEmpty recentSearches={[]} onSelectQuery={vi.fn()} />,
    );

    expect(screen.getByText("Trending today")).toBeTruthy();
    expect(screen.getAllByTestId("trending-card")).toHaveLength(2);
    expect(screen.getByText("Dune")).toBeTruthy();
  });

  it("leaves the search page empty of trending titles", () => {
    trendingState.trending = [
      trendingCard(1, "Dune"),
      trendingCard(2, "Shogun"),
    ];

    renderEmptyState(
      <SearchDialogEmpty
        recentSearches={[]}
        onSelectQuery={vi.fn()}
        variant="page"
      />,
    );

    expect(screen.queryByText("Trending today")).toBeNull();
    expect(screen.queryByText("Dune")).toBeNull();
  });

  it("renders recents and reports picks through onSelectQuery", () => {
    const onSelectQuery = vi.fn();
    renderEmptyState(
      <SearchDialogEmpty
        recentSearches={["shr"]}
        onSelectQuery={onSelectQuery}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /shr/ }));
    expect(onSelectQuery).toHaveBeenCalledWith("shr");
  });

  it("never renders nothing: falls back to a hint when every source is empty", () => {
    renderEmptyState(
      <SearchDialogEmpty recentSearches={[]} onSelectQuery={vi.fn()} />,
    );

    expect(screen.getByTestId("search-dialog-empty").textContent).toContain(
      "Start typing",
    );
  });
});

describe("useSearchRecents persistence", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it("writes recents to localStorage so they survive a reload", () => {
    const { result } = renderHook(() => useSearchRecents(true));

    act(() => result.current.saveRecentSearch("Dune"));

    expect(result.current.recentSearches).toEqual(["Dune"]);
    expect(
      JSON.parse(
        window.localStorage.getItem(RECENT_SEARCHES_STORAGE_KEY) ?? "[]",
      ),
    ).toEqual(["Dune"]);
  });

  it("hydrates recents from localStorage on mount", async () => {
    window.localStorage.setItem(
      RECENT_SEARCHES_STORAGE_KEY,
      JSON.stringify(["Shogun", "Dune"]),
    );

    const { result } = renderHook(() => useSearchRecents(true));

    expect(result.current.recentSearches).toEqual(["Shogun", "Dune"]);
  });

  it("clearing recents removes the stored copy too", () => {
    const { result } = renderHook(() => useSearchRecents(true));

    act(() => result.current.saveRecentSearch("Dune"));
    act(() => result.current.clearRecentSearches());

    expect(result.current.recentSearches).toEqual([]);
    expect(window.localStorage.getItem(RECENT_SEARCHES_STORAGE_KEY)).toBeNull();
  });
});
