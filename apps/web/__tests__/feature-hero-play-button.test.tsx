import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import {
  FeatureHeroActions,
  FeatureHeroPlayButton,
} from "@/components/hero/feature-hero-watchlist-info-pill";
import { FeatureFlagsProvider } from "@/components/providers/feature-flags-provider";
import { getDefaultSiteFlags } from "@/lib/flags/site-flags";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/components/watchlist/watchlist", () => ({
  WatchlistButton: () => null,
}));

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>
    <FeatureFlagsProvider flags={getDefaultSiteFlags()}>
      {children}
    </FeatureFlagsProvider>
  </QueryClientProvider>
);

describe("FeatureHeroPlayButton", () => {
  it("offers Play for movies", () => {
    render(
      <FeatureHeroPlayButton
        intent={{ href: "/movies/550", mediaType: "movie", contentId: 550 }}
        canPlay
        title="Fight Club"
      />,
      { wrapper },
    );

    expect(screen.getByRole("button", { name: /play/i })).toBeTruthy();
  });

  it("falls back to More Info when Play would only navigate", () => {
    render(
      <FeatureHeroPlayButton
        intent={{
          href: "/tvshows/1399",
          mediaType: "tv",
          contentId: 1399,
          localCoords: null,
        }}
        canPlay={false}
        title="Game of Thrones"
      />,
      { wrapper },
    );

    const link = screen.getByRole("link", { name: /more info/i });
    expect(link.getAttribute("href")).toBe("/tvshows/1399");
    expect(screen.queryByRole("button", { name: /play/i })).toBeNull();
  });

  it("offers Play from server-read progress before the device ledger loads", async () => {
    const tvIntent = {
      href: "/tvshows/1399",
      mediaType: "tv" as const,
      contentId: 1399,
      localCoords: null,
    };
    await act(async () => {
      render(
        <FeatureHeroActions
          intent={tvIntent}
          localCanPlay={false}
          showWatchlist
          title="Game of Thrones"
          playEligibleIds={Promise.resolve([1399])}
        />,
        { wrapper },
      );
    });

    expect(await screen.findByRole("button", { name: /play/i })).toBeTruthy();
    expect(screen.queryByText("More Info")).toBeNull();
  });
});
