import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CatalogShowcaseRow } from "@/components/catalog/catalog-genre-rail";
import { CatalogCategoryShowcase } from "@/components/catalog/catalog-category-showcase";
import type { MediaItem } from "@/lib/domain/typings";

const transition = vi.hoisted(() => vi.fn((update: () => void) => update()));
vi.mock("@/lib/view-transitions/tab-transition", () => ({
  runTabViewTransition: transition,
}));
vi.mock("@/components/view-transitions/tab-view-transition", () => ({
  TabViewTransition: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  TabIndicatorViewTransition: () => <span />,
  tabIndicatorTransitionName: (id: string) => id,
}));
vi.mock("@/components/catalog/catalog-suspense-fallbacks", () => ({
  CatalogRowFallback: () => <p>Initial loading</p>,
}));
vi.mock("@/components/trend/trend-client", () => ({
  TrendCarousel: ({ items }: { items: MediaItem[] }) => (
    <div>
      {items.map((item) => (
        <p key={item.id}>{item.id}</p>
      ))}
    </div>
  ),
  RecommendationSeed: ({
    options,
    selectedValue,
    onValueChange,
  }: {
    options: { value: string; title: string }[];
    selectedValue: string;
    onValueChange: (value: string) => void;
  }) => (
    <select
      aria-label="Genre"
      value={selectedValue}
      onChange={(event) => onValueChange(event.target.value)}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.title}
        </option>
      ))}
    </select>
  ),
}));

function row(rowId: string, title: string, id: number): CatalogShowcaseRow {
  return {
    rowId,
    title,
    href: "/",
    items: id ? [{ id, media_type: "movie" } as MediaItem] : [],
  };
}
const movies = [row("action", "Action", 101), row("drama", "Drama", 102)];
const series = [
  row("tv-action", "Action & Adventure", 201),
  row("tv-drama", "Drama", 202),
];
function pendingResponse() {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return {
    promise,
    resolve: (rows: CatalogShowcaseRow[]) =>
      resolve(new Response(JSON.stringify({ rows }))),
  };
}
const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  transition.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const showcase = () => (
  <CatalogCategoryShowcase
    pageKey="movies"
    initialRowsByKind={{ movie: movies, tv: null }}
  />
);

describe("catalog category continuity", () => {
  it("retries an empty response with a fresh request while retaining the current cards", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ rows: [] })));
    render(showcase());
    await act(async () =>
      fireEvent.click(screen.getByRole("tab", { name: "Series" })),
    );
    expect(screen.getByText("101")).toBeVisible();
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ rows: series })),
    );
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Retry" })),
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.getByText("201")).toBeVisible();
  });

  it("fetches fresh rows when the initial server response is empty", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ rows: movies })),
    );
    await act(async () => {
      render(
        <CatalogCategoryShowcase
          pageKey="movies"
          initialRowsByKind={{ movie: [], tv: null }}
        />,
      );
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText("101")).toBeVisible();
  });

  it("retains cards and controls, then reveals ready Series in a transition and caches both kinds", async () => {
    const request = pendingResponse();
    fetchMock.mockReturnValueOnce(request.promise);
    render(showcase());
    fireEvent.click(screen.getByRole("tab", { name: "Series" }));
    expect(screen.getByText("101")).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Genre" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    expect(transition).not.toHaveBeenCalled();
    await act(async () => request.resolve(series));
    expect(screen.getByText("201")).toBeVisible();
    expect(screen.getByRole("tab", { name: "Series" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(transition).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("tab", { name: "Movies" }));
    expect(screen.getByText("101")).toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: "Series" }));
    expect(screen.getByText("201")).toBeVisible();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("lets a click on Movies cancel an outstanding Series selection", async () => {
    const request = pendingResponse();
    fetchMock.mockReturnValueOnce(request.promise);
    render(showcase());
    fireEvent.click(screen.getByRole("tab", { name: "Series" }));
    fireEvent.click(screen.getByRole("tab", { name: "Movies" }));
    await act(async () => request.resolve(series));
    expect(screen.getByText("101")).toBeVisible();
    expect(screen.queryByText("201")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("keeps the chosen genre on the first uncached kind switch", async () => {
    const request = pendingResponse();
    fetchMock.mockReturnValueOnce(request.promise);
    render(showcase());
    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "drama" },
    });
    fireEvent.click(screen.getByRole("tab", { name: "Series" }));
    await act(async () => request.resolve(series));
    expect(screen.getByText("202")).toBeVisible();
    expect(screen.getByRole("combobox")).toHaveValue("tv-drama");
  });

  it("retains the row after failure and retries the failed request", async () => {
    fetchMock.mockResolvedValueOnce(new Response("", { status: 503 }));
    render(showcase());
    await act(async () =>
      fireEvent.click(screen.getByRole("tab", { name: "Series" })),
    );
    expect(screen.getByText("101")).toBeVisible();
    const retry = pendingResponse();
    fetchMock.mockReturnValueOnce(retry.promise);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await act(async () => retry.resolve(series));
    expect(screen.getByText("201")).toBeVisible();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("accepts initial fetch results after Strict Mode effect replay without duplicate requests", async () => {
    const request = pendingResponse();
    fetchMock.mockReturnValueOnce(request.promise);
    render(
      <StrictMode>
        <CatalogCategoryShowcase pageKey="movies" />
      </StrictMode>,
    );
    await act(async () => request.resolve(movies));
    expect(screen.getByText("101")).toBeVisible();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
