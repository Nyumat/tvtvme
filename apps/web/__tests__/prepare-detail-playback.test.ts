import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  scrapeLookupKeyFor,
  tmdbScrapeProviderOrderFor,
} from "@/hooks/use-scrape";
import { getDefaultSiteFlags, type SiteFlags } from "@/lib/flags/site-flags";
import { prepareDetailPlayback } from "@/lib/playback/prepare-detail-playback";
import {
  buildSourceLookupKey,
  sourceLookupCache,
} from "@/lib/playback/source-lookup-cache";
import { buildPinnedProviderResolveOrder } from "@/lib/scrape/next-provider";

const { fetchWithCapSession } = vi.hoisted(() => ({
  fetchWithCapSession: vi.fn(),
}));

vi.mock("@/lib/cap/client", () => ({
  probeCapSession: async () => true,
  fetchWithCapSession,
}));
vi.mock("@/lib/player/prefetch-policy", () => ({
  canPrefetchPlayback: () => true,
}));
vi.mock("@/lib/direct/prefetch-playback-player", () => ({
  prefetchDirectPlaybackPlayer: () => undefined,
}));
vi.mock("@/lib/scrape/prefetch-scrape-player", () => ({
  prefetchMoviScrapePlayer: () => undefined,
}));
vi.mock("@/lib/scrape/client-playback-warm", () => ({
  warmScrapePlaybackStart: () => undefined,
}));
vi.mock("@/lib/playback/browser-stream-probe", () => ({
  probeBrowserStream: async () => "playable",
}));

const proxyFlags = (): SiteFlags => ({
  ...getDefaultSiteFlags(),
  defaultProxyPlayback: true,
  directScrapeProviderAvailable: false,
});

afterEach(() => {
  sourceLookupCache.clear();
  fetchWithCapSession.mockReset();
});

describe("prepareDetailPlayback", () => {
  it("starts the lookup the detail hero joins for a movie", async () => {
    const flags = proxyFlags();
    const providerOrder = buildPinnedProviderResolveOrder(
      tmdbScrapeProviderOrderFor(flags),
    );
    expect(providerOrder.length).toBeGreaterThan(0);

    // The race requests several providers at once; hold them all open.
    const pending: Array<{
      providerId: string;
      resolve: (value: Response) => void;
    }> = [];
    fetchWithCapSession.mockImplementation(
      (_url: string, init: { body: string }) =>
        new Promise<Response>((resolve) => {
          pending.push({
            providerId: JSON.parse(init.body).providerId,
            resolve,
          });
        }),
    );

    prepareDetailPlayback(
      { href: "/movies/550", mediaType: "movie", contentId: 550 },
      { flags, queryClient: new QueryClient(), commit: true },
    );
    await vi.waitFor(() => expect(fetchWithCapSession).toHaveBeenCalled());

    const heroRunner = vi.fn();
    const joined = sourceLookupCache.lookup(
      buildSourceLookupKey({
        lookupKey: scrapeLookupKeyFor({ mediaType: "movie", tmdbId: 550 }),
        providerOrder,
      }),
      heroRunner,
      { signal: new AbortController().signal },
    );
    for (const request of pending) {
      request.resolve(
        new Response(
          JSON.stringify({
            ok: true,
            providerId: request.providerId,
            playUrl: "https://cdn.example/master.m3u8",
            streamKind: "hls",
            maxVideoHeight: 1080,
          }),
        ),
      );
    }

    await expect(joined).resolves.toMatchObject({
      winner: { payload: { playUrl: "https://cdn.example/master.m3u8" } },
    });
    expect(heroRunner).not.toHaveBeenCalled();
  });

  it("prepares the proxy race under proxy-only policy with Direct enabled", async () => {
    const flags = {
      ...proxyFlags(),
      proxyModeOnly: true,
      directScrapeProviderAvailable: true,
      tmdbScrapeProviders: Object.fromEntries(
        Object.keys(getDefaultSiteFlags().tmdbScrapeProviders).map((id) => [
          id,
          id === "direct" || id === "vidrock",
        ]),
      ),
    };
    const requested: string[] = [];
    fetchWithCapSession.mockImplementation(async (_url, init) => {
      const { providerId } = JSON.parse(init.body);
      requested.push(providerId);
      return new Response(
        JSON.stringify({
          ok: true,
          providerId,
          playUrl: "/api/scrape/play/test/asset",
          streamKind: "hls",
          maxVideoHeight: 720,
          defaultAudioLang: "en",
        }),
      );
    });

    prepareDetailPlayback(
      { href: "/movies/552", mediaType: "movie", contentId: 552 },
      { flags, queryClient: new QueryClient(), commit: true },
    );

    await vi.waitFor(() => {
      expect(requested).toContain("direct");
      expect(requested).toContain("vidrock");
    });
  });

  it("does nothing when the default server is an embed", () => {
    prepareDetailPlayback(
      { href: "/movies/551", mediaType: "movie", contentId: 551 },
      {
        flags: { ...proxyFlags(), defaultProxyPlayback: false },
        queryClient: new QueryClient(),
        commit: true,
      },
    );
    expect(fetchWithCapSession).not.toHaveBeenCalled();
  });
});
