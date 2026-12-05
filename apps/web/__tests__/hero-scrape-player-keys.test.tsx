import { act, render, screen, cleanup } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { HeroScrapePlayerPanel } from "@/components/hero/hero-scrape-player-panel";
import { FeatureFlagsProvider } from "@/components/providers/feature-flags-provider";
import { getDefaultSiteFlags } from "@/lib/flags/site-flags";
import { scrapeServer } from "@/lib/stores/playback-mode-store";
import type { PlayableManifest } from "@tvtvme/playback";

vi.mock("next/dynamic", () => ({
  default: () =>
    function PlaybackShellStub() {
      return null;
    },
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const wrapper = ({ children }: { children: ReactNode }) => (
  <FeatureFlagsProvider flags={getDefaultSiteFlags()}>
    {children}
  </FeatureFlagsProvider>
);

const manifest: PlayableManifest = {
  id: "stream-1",
  origin: "scrape",
  url: "https://example.com/stream.m3u8",
  kind: "hls",
  providerId: "provider",
  providerLabel: "Provider",
  subtitles: [],
};

it("mounts the player and status panel on distinct keys while scraping", () => {
  vi.useFakeTimers();
  const errors: string[] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => {
    errors.push(args.map(String).join(" "));
  };

  try {
    render(
      <HeroScrapePlayerPanel
        selectedServer={scrapeServer}
        scrapeStatus="scraping"
        scrapeResult={null}
        playbackManifest={manifest}
        scrapeError={null}
        sourceOverlayItems={[
          {
            id: "vidsrc",
            name: "VidSrc",
            kind: "embed",
            status: "available",
          },
        ]}
        playbackTitle="Test"
        progressKey={{ mediaType: "movie", contentId: 6 }}
        imdbId={null}
        isTv={false}
        onSelectEmbedServer={vi.fn()}
        playbackGeneration={6}
        onFatalError={vi.fn()}
      />,
      { wrapper },
    );

    act(() => {
      vi.advanceTimersByTime(300);
    });

    expect(screen.getByRole("status").textContent ?? "").not.toMatch(
      /Starting|Attempting|Provider/,
    );
    expect(screen.getByRole("img", { name: "tvtvme" })).toBeTruthy();
    expect(
      screen.queryByRole("button", {
        name: "Try alternate player (may show ads)",
      }),
    ).toBeNull();
    expect(errors.some((message) => message.includes("same key"))).toBe(false);
  } finally {
    console.error = originalError;
  }
});
