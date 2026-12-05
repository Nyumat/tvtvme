import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HomeProviderGenreShowcase } from "@/components/home/home-provider-genre-showcase";
import type { ProviderWatchBrand } from "@/components/provider/provider-watch-select";
import type { MediaItem } from "@/lib/domain/typings";

vi.mock("@/components/catalog/catalog-card-skeletons", () => ({
  CatalogCarouselTileSkeleton: () => <span>Loading</span>,
}));
vi.mock("@/components/catalog/catalog-hub-row", () => ({
  CatalogHubRow: ({
    header,
    children,
  }: {
    header: ReactNode;
    children: ReactNode;
  }) => (
    <section>
      {header}
      {children}
    </section>
  ),
  CatalogHubRowToolbar: ({
    heading,
    trailing,
  }: {
    heading: ReactNode;
    trailing: ReactNode;
  }) => (
    <div>
      {heading}
      {trailing}
    </div>
  ),
}));
vi.mock("@/components/catalog/catalog-genre-rail", () => ({
  MoviesSeriesTabs: ({
    onChange,
  }: {
    onChange: (kind: "movie" | "tv") => void;
  }) => (
    <div>
      <button onClick={() => onChange("movie")}>Movies</button>
      <button onClick={() => onChange("tv")}>Series</button>
    </div>
  ),
}));
vi.mock("@/components/provider/provider-watch-select", () => ({
  ProviderWatchSelect: ({
    providers,
    value,
    onValueChange,
    onProviderPrefetch,
    onMenuOpen,
  }: {
    providers: ProviderWatchBrand[];
    value: string;
    onValueChange: (value: string) => void;
    onProviderPrefetch: (value: string) => void;
    onMenuOpen?: () => void;
  }) => (
    <select
      aria-label="Provider"
      value={value}
      onMouseEnter={() => onProviderPrefetch(value)}
      onClick={() => onMenuOpen?.()}
      onChange={(event) => onValueChange(event.target.value)}
    >
      {providers.map((provider) => (
        <option
          key={provider.id}
          value={provider.id}
          onMouseEnter={() => onProviderPrefetch(String(provider.id))}
        >
          {provider.name}
        </option>
      ))}
    </select>
  ),
}));
vi.mock("@/components/movie/movie-card", () => ({
  MovieCard: ({ title }: { title: string }) => <p>{title}</p>,
}));
vi.mock("@/components/tv/tv-card", () => ({
  TvCard: ({ name }: { name: string }) => <p>{name}</p>,
}));
vi.mock("@/components/ui/carousel", () => ({
  CarouselItem: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock("@/components/view-transitions/tab-view-transition", () => ({
  TabViewTransition: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock("@/lib/catalog-card-presentation", () => ({
  useCatalogCardStyle: () => "poster",
  carouselItemClassName: () => "",
}));
vi.mock("@/lib/view-transitions/tab-transition", () => ({
  runTabViewTransition: (update: () => void) => update(),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const providers = [{ id: 8011, name: "Example", surface: "streaming" }];

describe("provider showcase recovery", () => {
  it.each([
    () => new Response(null, { status: 503 }),
    () => Response.json({ error: "Unavailable" }),
  ])("keeps controls and retries fresh data after failure", async (failure) => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(failure())
      .mockResolvedValueOnce(
        Response.json({ items: [{ id: 55, title: "Recovered" }] }),
      );
    vi.stubGlobal("fetch", fetchMock);
    // Each case uses a different provider so valid cached results stay isolated.
    const providerId = failure().status === 503 ? 8011 : 8012;
    render(
      <HomeProviderGenreShowcase
        providers={[{ ...providers[0], id: providerId }]}
        defaultProviderId={providerId}
      />,
    );
    expect(await screen.findByRole("button", { name: "Retry" })).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Provider" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Series" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Recovered")).toBeVisible();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps controls for valid empty results and allows switching kinds", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ items: [] }))
      .mockResolvedValueOnce(
        Response.json({ items: [{ id: 77, name: "Available series" }] }),
      );
    vi.stubGlobal("fetch", fetchMock);
    render(
      <HomeProviderGenreShowcase
        providers={providers}
        defaultProviderId={8013}
      />,
    );
    expect(await screen.findByText("No titles available.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Series" }));
    expect(await screen.findByText("Available series")).toBeVisible();
  });

  it("opens without fetching every brand and warms only the visible kind", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        Response.json({ items: [{ id: 99, title: "Hovered movie" }] }),
      );
    vi.stubGlobal("fetch", fetchMock);
    render(
      <HomeProviderGenreShowcase
        providers={[
          { ...providers[0], id: 8020 },
          { ...providers[0], id: 8021, name: "Another brand" },
        ]}
        defaultProviderId={8020}
        initialItemsByKey={{
          "8020:movie": [{ id: 88, title: "Visible movie" } as MediaItem],
        }}
      />,
    );
    fireEvent.click(screen.getByRole("combobox", { name: "Provider" }));
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.mouseEnter(screen.getByRole("option", { name: "Another brand" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByRole("combobox", { name: "Provider" }), {
      target: { value: "8021" },
    });
    expect(await screen.findByText("Hovered movie")).toBeVisible();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("pageKey=movies");
  });

  it("handles failed prefetch and keeps already loaded cards available", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("Offline"));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <HomeProviderGenreShowcase
        providers={[{ ...providers[0], id: 8014 }]}
        defaultProviderId={8014}
        initialItemsByKey={{
          "8014:movie": [{ id: 88, title: "Existing movie" } as MediaItem],
        }}
      />,
    );
    expect(screen.getByText("Existing movie")).toBeVisible();
    fireEvent.mouseEnter(screen.getByRole("combobox", { name: "Provider" }));
    fireEvent.click(screen.getByRole("button", { name: "Series" }));
    expect(await screen.findByRole("button", { name: "Retry" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Movies" }));
    expect(await screen.findByText("Existing movie")).toBeVisible();
  });
});
