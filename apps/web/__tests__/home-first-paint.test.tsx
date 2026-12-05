// @vitest-environment node
import { PassThrough } from "node:stream";
import { renderToPipeableStream } from "react-dom/server";
import type { ReactNode } from "react";
import { RequestCatalogCardStyle } from "@/components/providers/request-catalog-card-style";
import { RouteLoadingBoundary } from "@/components/view-transitions/route-loading-boundary";
import { afterEach, expect, it, vi } from "vitest";

const pending = vi.hoisted(() => ({
  hero: vi.fn(
    () =>
      new Promise(() => {
        /* Intentionally unresolved upstream. */
      }),
  ),
  flags: vi.fn(
    () =>
      new Promise(() => {
        /* Intentionally unresolved upstream. */
      }),
  ),
  snapshot: vi.fn(),
}));
vi.mock("@/lib/server/catalog-hub-feature", () => ({
  getHomeMovieHubFeature: pending.hero,
}));
vi.mock("@/lib/flags/site-flags-server", () => ({
  getCachedSiteFlags: pending.flags,
}));
vi.mock("@/lib/server/hub-snapshots", () => ({
  getSnapshotHomeHero: pending.snapshot,
}));
vi.mock("@/lib/server/route-cache-life", () => ({
  applyCatalogHourCacheLife: () => undefined,
}));
vi.mock("@/lib/server/hub-index-page", () => ({
  resolveHubIndexPageBackdrops: () => ({ backdrop: null, heroBackdrops: [] }),
}));
vi.mock("@/components/catalog/index-page", () => ({
  IndexPage: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
}));
vi.mock("@/components/home/home-hub-feature-hero", () => ({
  HomeHubFeatureHero: ({
    hubFeature,
  }: {
    hubFeature: { item: { title: string } };
  }) => <h1>{hubFeature.item.title}</h1>,
}));
vi.mock("@/components/catalog/catalog-suspense-fallbacks", () => ({
  CatalogRowFallback: () => null,
  CatalogRankedRowFallback: () => null,
  RecentlyWatchedRowFallback: () => null,
}));
vi.mock("@/components/home/home-provider-genre-showcase-section", () => ({
  HomeProviderGenreShowcaseSection: () => <div>Providers</div>,
}));
vi.mock("@/components/home/home-sections", () => ({
  HomePopularMoviesCarousel: () => <div>Popular movies</div>,
  HomePopularTvCarousel: () => null,
}));
vi.mock("@/components/catalog/catalog-category-showcase-server", () => ({
  CatalogCategoryShowcaseServer: () => null,
}));
vi.mock("@/components/home/recently-watched-row", () => ({
  HomeRecentlyWatched: () => null,
}));
vi.mock("@/components/home/home-top10-today", () => ({
  HomeTop10Today: () => null,
}));
vi.mock("@/components/home/home-up-next-section", () => ({
  HomeUpNextSection: () => null,
}));
import { HomeHubPage } from "@/components/home/home-hub-page";

afterEach(() => vi.clearAllMocks());

async function firstShell(
  children: ReactNode = <HomeHubPage becauseYouWatched={null} />,
) {
  let html = "";
  const output = new PassThrough();
  output.on("data", (chunk) => {
    html += chunk.toString();
  });
  let stream: ReturnType<typeof renderToPipeableStream>;
  await new Promise<void>((resolve, reject) => {
    stream = renderToPipeableStream(
      <RequestCatalogCardStyle fallback="poster">
        <RouteLoadingBoundary>{children}</RouteLoadingBoundary>
      </RequestCatalogCardStyle>,
      {
        onShellReady() {
          stream.pipe(output);
          resolve();
        },
        onShellError: reject,
        onError() {
          /* Expected when unresolved reads are aborted. */
        }, // Aborting deliberately unresolved remote reads is expected.
      },
    );
  });
  stream!.abort();
  return html;
}

it("streams a visible home fallback even before the route resolves", async () => {
  const neverReady = new Promise<void>(() => {
    // Keep the route pending while inspecting the first streamed frame.
  });
  function PendingRoute(): ReactNode {
    throw neverReady;
  }
  const html = await firstShell(<PendingRoute />);
  expect(html).toContain("Loading home page");
  expect(html).toContain("Loading featured titles");
  expect(html).not.toContain('class="min-h-48"');
});

it("streams real snapshot content and independent rows while hero and flags never resolve", async () => {
  pending.snapshot.mockReturnValue({
    items: [{ id: 1, title: "Featured immediately" }],
    backdrop: null,
  });
  const html = await firstShell();
  expect(html).toContain("Featured immediately");
  expect(html).toContain("Popular movies");
  expect(html).toContain("Providers");
});

it("reserves a visible hero when no snapshot is available without blocking other rows", async () => {
  pending.snapshot.mockReturnValue(null);
  const html = await firstShell();
  expect(html).toContain("Loading featured titles");
  expect(html).toContain("Popular movies");
});
