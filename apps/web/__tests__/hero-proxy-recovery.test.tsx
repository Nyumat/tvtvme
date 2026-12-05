import { videoServers } from "@/lib/stores/video-servers";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useHeroScrapePlayback } from "@/hooks/use-hero-scrape-playback";
import { getDefaultSiteFlags } from "@/lib/flags/site-flags";
import {
  usePlaybackModeStore,
  scrapeServer,
} from "@/lib/stores/playback-mode-store";
import { useEmbedServerStore } from "@/lib/stores/embed-server-store";
import { useEpisodeStore } from "@/lib/stores/episode-store";
import { sourceLookupCache } from "@/lib/playback/source-lookup-cache";
import { useAppSettingsStore } from "@/lib/stores/app-settings-store";

const mocks = vi.hoisted(() => ({
  patchSettings: vi.fn(),
  catalog: "tvshows",
  fetch: vi.fn(),
  loadStreams: vi.fn(),
  reset: vi.fn(),
  tryNextStream: vi.fn(),
}));
import { AppSettingsSync } from "@/components/providers/app-settings-sync";
vi.mock("@/lib/cap/client", () => ({
  fetchWithCapSession: mocks.fetch,
  probeCapSession: vi.fn(),
}));
vi.mock("@/components/providers/feature-flags-provider", () => ({
  useFeatureFlags: () => flags,
  useFeatureFlagsReady: () => true,
}));
vi.mock("@/hooks/use-tv-detail-catalog", () => ({
  useTvDetailCatalog: () => mocks.catalog,
}));
vi.mock("@/hooks/use-server-availability-query", () => ({
  useServerAvailabilityQuery: vi.fn(),
}));
vi.mock("@/hooks/use-playback-complete-actions", () => ({
  usePlaybackCompleteActions: () => ({ applyPlaybackComplete: vi.fn() }),
}));
vi.mock("@/lib/direct/prefetch-playback-player", () => ({
  prefetchDirectPlaybackPlayer: vi.fn(),
}));
vi.mock("@/lib/scrape/prefetch-scrape-player", () => ({
  prefetchMoviScrapePlayer: vi.fn(),
}));
vi.mock("@/hooks/use-direct-movie-playback", () => ({
  useDirectPlayback: () => ({
    status: "idle",
    error: null,
    activeStream: null,
    rankedStreams: [],
    loadStreams: mocks.loadStreams,
    reset: mocks.reset,
    tryNextStream: mocks.tryNextStream,
  }),
}));
let flags = getDefaultSiteFlags();
flags.directScrapeProviderAvailable = false;
flags.tmdbScrapeProviders = Object.fromEntries(
  Object.keys(flags.tmdbScrapeProviders).map((id) => [
    id,
    id === "vidrock" || id === "bingr" || id === "moviesapi",
  ]),
);
const media = {
  id: 550,
  title: "Test movie",
  media_type: "movie" as const,
  genre_ids: [],
  original_language: "en",
  original_title: "Test movie",
  overview: "",
  popularity: 0,
  vote_average: 0,
  vote_count: 0,
  adult: false,
  video: false,
  release_date: "2020-01-01",
};
const animeMedia = { ...media, id: 1399 };

describe("hero proxy recovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.catalog = "tvshows";
    sourceLookupCache.clear();
    flags.defaultProxyPlayback = true;
    flags.noAdsModeDefault = false;
    flags.directScrapeProviderAvailable = false;
    flags.tmdbScrapeProviders.direct = false;
    flags.proxyModeOnly = false;
    flags.iframeModeOnly = false;
    flags.embedProviders.vidnest = true;
    useEmbedServerStore.setState({
      unavailableServerIds: [],
      serverOverrides: [],
    });
    useEpisodeStore.setState(useEpisodeStore.getInitialState());
    usePlaybackModeStore.setState({
      playbackContextKey: null,
      selectedServer: scrapeServer,
      hasUserSelectedPlaybackServer: false,
    });
    useAppSettingsStore.setState({ noAdsMode: false });
  });
  it("keeps fallback local, resets on each title, and never saves selector choices", async () => {
    mocks.fetch.mockResolvedValue({
      json: async () => ({ ok: false, error: "Unavailable" }),
    });
    const view = renderHook(
      ({ id }) =>
        useHeroScrapePlayback({
          media: { ...media, id },
          mediaType: "movie",
          isPlayingVideo: true,
        }),
      {
        initialProps: { id: 550 },
        wrapper: ({ children }) => (
          <>
            <AppSettingsSync />
            {children}
          </>
        ),
      },
    );
    await waitFor(() =>
      expect(view.result.current.scrapeChrome.scrapeStatus).toBe("error"),
    );
    expect(
      view.result.current.sourceOverlayItems.some(
        (item) => item.kind === "embed",
      ),
    ).toBe(true);
    act(() => view.result.current.handleSelectEmbedServer("vidsrc"));
    expect(usePlaybackModeStore.getState().selectedServer.id).toBe("vidsrc");
    expect(mocks.patchSettings).not.toHaveBeenCalled();
    view.rerender({ id: 551 });
    expect(view.result.current.selectedServer.id).toBe("scrape");
    expect(usePlaybackModeStore.getState().selectedServer.id).toBe("scrape");
    view.unmount();
  });

  it("resets iframe on the next episode and on reopening the same episode", () => {
    mocks.fetch.mockImplementation(
      () =>
        new Promise(() => {
          /* Keep source lookup pending. */
        }),
    );
    useEpisodeStore.setState({
      tvShowId: "1399",
      seasonNumber: 1,
      selectedEpisode: {
        id: 1,
        name: "Episode",
        overview: "",
        episode_number: 1,
        air_date: "",
        still_path: null,
        runtime: null,
      },
    });
    const view = renderHook(
      ({ playing }) =>
        useHeroScrapePlayback({
          media: animeMedia,
          mediaType: "tv",
          isPlayingVideo: playing,
        }),
      { initialProps: { playing: true } },
    );
    act(() => view.result.current.handleSelectEmbedServer("vidsrc"));
    expect(view.result.current.selectedServer.id).toBe("vidsrc");
    act(() =>
      useEpisodeStore.setState({
        selectedEpisode: {
          ...useEpisodeStore.getState().selectedEpisode!,
          episode_number: 2,
        },
      }),
    );
    expect(view.result.current.selectedServer.id).toBe("scrape");
    act(() => view.result.current.handleSelectEmbedServer("vidsrc"));
    view.rerender({ playing: false });
    view.rerender({ playing: true });
    expect(view.result.current.selectedServer.id).toBe("scrape");
    view.unmount();
  });

  it.each(["proxy", "iframe"] as const)(
    "enforces a live %s-only Flipt policy without saving it",
    (policy) => {
      const view = renderHook(
        () =>
          useHeroScrapePlayback({
            media,
            mediaType: "movie",
            isPlayingVideo: true,
          }),
        {
          wrapper: ({ children }) => (
            <>
              <AppSettingsSync />
              {children}
            </>
          ),
        },
      );
      act(() => view.result.current.handleSelectEmbedServer("vidsrc"));
      flags = {
        ...flags,
        proxyModeOnly: policy === "proxy",
        iframeModeOnly: policy === "iframe",
        policyGeneration: flags.policyGeneration + policy,
      };
      view.rerender();
      expect(view.result.current.selectedServer.id === "scrape").toBe(
        policy === "proxy",
      );
      act(() => view.result.current.handleSelectEmbedServer("vidsrc"));
      expect(view.result.current.selectedServer.id === "scrape").toBe(
        policy === "proxy",
      );
      expect(mocks.patchSettings).not.toHaveBeenCalled();
      view.unmount();
    },
  );

  it("starts on detail load, reuses the pending lookup on Play, and cancels on unmount", async () => {
    const signals: AbortSignal[] = [];
    mocks.fetch.mockImplementation((_url, init) => {
      signals.push(init.signal);
      return new Promise(() => {
        /* Intentionally keep discovery pending. */
      });
    });
    const view = renderHook(
      ({ playing }) =>
        useHeroScrapePlayback({
          media,
          mediaType: "movie",
          isPlayingVideo: playing,
        }),
      { initialProps: { playing: false } },
    );
    await waitFor(() => expect(signals.length).toBeGreaterThan(0));
    const count = signals.length;
    view.rerender({ playing: true });
    expect(signals).toHaveLength(count);
    view.unmount();
    await waitFor(() =>
      expect(signals.every((signal) => signal.aborted)).toBe(true),
    );
  });

  it("honors a server picked before Play, then resets it on exit", () => {
    mocks.fetch.mockImplementation(
      () =>
        new Promise(() => {
          /* Keep lookup pending. */
        }),
    );
    const view = renderHook(
      ({ playing }) =>
        useHeroScrapePlayback({
          media,
          mediaType: "movie",
          isPlayingVideo: playing,
        }),
      {
        initialProps: { playing: false },
      },
    );
    act(() => view.result.current.handleSelectEmbedServer("vidsrc"));
    view.rerender({ playing: true });
    expect(view.result.current.selectedServer.id).toBe("vidsrc");
    view.rerender({ playing: false });
    expect(view.result.current.selectedServer.id).toBe("scrape");
    expect(mocks.patchSettings).not.toHaveBeenCalled();
    view.unmount();
  });

  it("keeps proxy-only playback in the race and recovers a failed Direct fallback", async () => {
    flags = {
      ...flags,
      proxyModeOnly: true,
      directScrapeProviderAvailable: true,
      tmdbScrapeProviders: { ...flags.tmdbScrapeProviders, direct: true },
    };
    let proxiesAvailable = false;
    const requested: string[] = [];
    mocks.fetch.mockImplementation(async (_url, init) => {
      const { providerId } = JSON.parse(init.body);
      requested.push(providerId);
      return {
        json: async () =>
          providerId === "direct" || proxiesAvailable
            ? {
                ok: true,
                providerId,
                playUrl: "/api/scrape/play/test/asset",
                streamKind: "hls",
                maxVideoHeight: 720,
                defaultAudioLang: "en",
              }
            : { ok: false, providerId, error: "Unavailable" },
      };
    });
    const { result } = renderHook(() =>
      useHeroScrapePlayback({
        media,
        mediaType: "movie",
        isPlayingVideo: true,
      }),
    );

    await waitFor(() =>
      expect(result.current.activeScrape.result?.providerId).toBe("direct"),
    );
    expect(result.current.isDirectMode).toBe(false);
    expect(mocks.loadStreams).not.toHaveBeenCalled();
    expect(requested).toContain("vidrock");

    proxiesAvailable = true;
    act(() =>
      result.current.handleScrapedPlaybackError(
        result.current.playbackGeneration,
        false,
      ),
    );
    await waitFor(() =>
      expect(result.current.activeScrape.result?.providerId).toMatch(
        /^(vidrock|bingr|moviesapi)$/,
      ),
    );
    expect(requested.filter((id) => id === "direct")).toHaveLength(1);
  });

  it("preserves proxy under a proxy-only policy and allows retries", async () => {
    flags = { ...flags, proxyModeOnly: true };
    mocks.fetch.mockResolvedValue({
      json: async () => ({ ok: false, error: "Unavailable" }),
    });
    const { result } = renderHook(() =>
      useHeroScrapePlayback({
        media,
        mediaType: "movie",
        isPlayingVideo: true,
      }),
    );
    await waitFor(() =>
      expect(result.current.activeScrape.status).toBe("error"),
    );
    expect(usePlaybackModeStore.getState().selectedServer.id).toBe("scrape");
    expect(result.current.activeScrape.error).toBeTruthy();
    mocks.fetch.mockImplementation(async (_url, init) => ({
      json: async () => ({
        ok: true,
        providerId: JSON.parse(init.body).providerId,
        playUrl: "/api/scrape/play/test/asset",
        maxVideoHeight: 1080,
        streamKind: "hls",
      }),
    }));
    act(() => result.current.handleRetryAllScraping());
    await waitFor(() =>
      expect(result.current.activeScrape.status).toBe("playing"),
    );
    expect(usePlaybackModeStore.getState().selectedServer.id).toBe("scrape");
    expect(result.current.activeScrape.error).toBeNull();
    expect(result.current.activeScrape.manifest).not.toBeNull();
    expect(result.current.scrapeChrome.canFindNextSource).toBe(true);
    expect(result.current.scrapeChrome.onFindNextSource).toBeTypeOf("function");
    const previousProvider = result.current.activeScrape.result?.providerId;
    act(() => result.current.scrapeChrome.onFindNextSource?.());
    await waitFor(() =>
      expect(result.current.activeScrape.result?.providerId).not.toBe(
        previousProvider,
      ),
    );
  });

  it("stays on proxy until the user switches to iframe", async () => {
    mocks.fetch.mockResolvedValue({
      json: async () => ({ ok: false, error: "Unavailable" }),
    });
    const { result } = renderHook(() =>
      useHeroScrapePlayback({
        media,
        mediaType: "movie",
        isPlayingVideo: true,
      }),
    );
    await waitFor(() =>
      expect(result.current.scrapeChrome.scrapeStatus).toBe("error"),
    );
    expect(result.current.scrapeChrome.scrapeStatus).toBe("error");
    expect(result.current.scrapeChrome.scrapeItems.length).toBeGreaterThan(0);
    expect(usePlaybackModeStore.getState().selectedServer.id).toBe("scrape");

    act(() => result.current.handleSelectEmbedServer("vidsrc"));

    expect(usePlaybackModeStore.getState().selectedServer.id).toBe("vidsrc");
    expect(useAppSettingsStore.getState().noAdsMode).toBe(false);
    expect(result.current.scrapeChrome.scrapeStatus).toBe("error");
    expect(
      result.current.scrapeChrome.scrapeItems.every(
        (item) => item.status === "failure" || item.status === "unavailable",
      ),
    ).toBe(true);
  });
  it.each([false, true])(
    "recovers anime to Direct with no-ads=%s",
    async (noAdsMode) => {
      flags.directScrapeProviderAvailable = true;
      useAppSettingsStore.setState({ noAdsMode });
      useEpisodeStore.setState({
        tvShowId: "1399",
        seasonNumber: 1,
        isAnimeEpisode: true,
        anilistId: 16498,
        relativeEpisodeNumber: 1,
        mappingConfidence: "high",
        selectedEpisode: {
          id: 1,
          name: "Episode",
          overview: "",
          episode_number: 1,
          air_date: "",
          still_path: null,
          runtime: null,
        },
      });
      mocks.fetch.mockResolvedValue({
        json: async () => ({ ok: false, error: "Unavailable" }),
      });
      const { result } = renderHook(() =>
        useHeroScrapePlayback({
          media: animeMedia,
          mediaType: "tv",
          isPlayingVideo: true,
        }),
      );
      await waitFor(() => expect(result.current.isDirectMode).toBe(true));
      expect(mocks.loadStreams).toHaveBeenCalled();
      expect(usePlaybackModeStore.getState().selectedServer.id).toBe("scrape");
    },
  );

  it("routes fatal failures to an alternative first, then stall failover, ignoring stale players", async () => {
    mocks.fetch.mockImplementation(async (_url, init) => ({
      json: async () => ({
        ok: true,
        providerId: JSON.parse(init.body).providerId,
        playUrl: `/api/scrape/play/${JSON.parse(init.body).providerId}/asset`,
        maxVideoHeight: 1080,
        streamKind: "hls",
      }),
    }));
    const { result } = renderHook(() =>
      useHeroScrapePlayback({
        media,
        mediaType: "movie",
        isPlayingVideo: true,
      }),
    );
    await waitFor(() =>
      expect(result.current.activeScrape.status).toBe("playing"),
    );
    const oldGeneration = result.current.playbackGeneration;
    const oldFatal = result.current.handleScrapedPlaybackError;
    const provider = result.current.activeScrape.result?.providerId;
    mocks.fetch.mockClear();

    act(() => oldFatal(oldGeneration, false));
    await waitFor(() => {
      expect(result.current.activeScrape.status).toBe("playing");
      expect(result.current.activeScrape.result?.providerId).not.toBe(provider);
    });
    // A dead winner tries the alternatives first; refresh is the last resort.
    const recovered = result.current.activeScrape.result?.providerId;
    expect(recovered).not.toBe(provider);
    expect(result.current.playbackGeneration).toBeGreaterThan(oldGeneration);
    // One lookup across the two untried providers; the dead winner is excluded.
    expect(mocks.fetch).toHaveBeenCalledTimes(2);

    act(() => oldFatal(oldGeneration, false));
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    act(() =>
      result.current.handleScrapedPlaybackStallFailover(
        result.current.playbackGeneration,
      ),
    );
    await waitFor(() => {
      expect(result.current.activeScrape.status).toBe("playing");
      expect(result.current.activeScrape.result?.providerId).not.toBe(
        recovered,
      );
    });

    const currentGeneration = result.current.playbackGeneration;
    act(() => result.current.handleSelectEmbedServer("vidsrc"));
    mocks.fetch.mockClear();
    act(() =>
      result.current.handleScrapedPlaybackError(currentGeneration, true),
    );
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each([
    "automatic",
    "explicit-mode",
    "explicit-provider",
    "disabled",
    "unavailable",
    "proxy-policy",
    "no-ads",
  ] as const)(
    "never automatically switches slow anime lookup to iframe (%s)",
    async (mode) => {
      vi.useFakeTimers();
      mocks.catalog = "anime";
      mocks.fetch.mockImplementation(
        () =>
          new Promise(() => {
            /* Keep source lookup pending. */
          }),
      );
      useEpisodeStore.setState({
        tvShowId: "1399",
        seasonNumber: 1,
        isAnimeEpisode: true,
        anilistId: 16498,
        relativeEpisodeNumber: 1,
        mappingConfidence: "low",
        selectedEpisode: {
          id: 1,
          name: "Episode",
          overview: "",
          episode_number: 1,
          air_date: "",
          still_path: null,
          runtime: null,
        },
      });
      usePlaybackModeStore.setState({
        hasUserSelectedPlaybackServer: mode === "explicit-mode",
      });
      flags.embedProviders.vidnest = mode !== "disabled";
      flags.proxyModeOnly = mode === "proxy-policy";
      useAppSettingsStore.setState({ noAdsMode: mode === "no-ads" });
      if (mode === "unavailable") {
        useEmbedServerStore.setState({ unavailableServerIds: ["vidnest"] });
      }
      const view = renderHook(() =>
        useHeroScrapePlayback({
          media: animeMedia,
          mediaType: "tv",
          isPlayingVideo: true,
        }),
      );
      try {
        if (mode === "explicit-provider") {
          act(() => view.result.current.handleSelectScrapeProvider("wco"));
        }
        await act(async () => {
          await vi.advanceTimersByTimeAsync(8_000 + 1);
        });
        expect(usePlaybackModeStore.getState().selectedServer.id).toBe(
          "scrape",
        );
        // An automatic anime-first effect must not switch the embed back.
        await act(async () => {
          await vi.advanceTimersByTimeAsync(8_000);
        });
        expect(usePlaybackModeStore.getState().selectedServer.id).toBe(
          "scrape",
        );
      } finally {
        view.unmount();
        sourceLookupCache.clear();
        vi.useRealTimers();
      }
    },
  );

  it("cancels an old episode's anime fallback timer", async () => {
    vi.useFakeTimers();
    mocks.catalog = "anime";
    mocks.fetch.mockImplementation(
      () =>
        new Promise(() => {
          /* Keep source lookup pending. */
        }),
    );
    useEpisodeStore.setState({
      tvShowId: "1399",
      seasonNumber: 1,
      isAnimeEpisode: true,
      anilistId: 16498,
      relativeEpisodeNumber: 1,
      mappingConfidence: "low",
      selectedEpisode: {
        id: 1,
        name: "Episode",
        overview: "",
        episode_number: 1,
        air_date: "",
        still_path: null,
        runtime: null,
      },
    });
    const view = renderHook(() =>
      useHeroScrapePlayback({
        media: animeMedia,
        mediaType: "tv",
        isPlayingVideo: true,
      }),
    );
    try {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(8_000 - 1_000);
      });
      act(() => useEpisodeStore.setState({ relativeEpisodeNumber: 2 }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_001);
      });
      expect(usePlaybackModeStore.getState().selectedServer.id).toBe("scrape");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(8_000);
      });
      expect(usePlaybackModeStore.getState().selectedServer.id).toBe("scrape");
    } finally {
      view.unmount();
      sourceLookupCache.clear();
      vi.useRealTimers();
    }
  });
});

it.each(["explicit", "iframe-policy"] as const)(
  "uses configured anime iframe default for %s",
  (reason) => {
    mocks.catalog = "anime";
    flags.iframeModeOnly = reason === "iframe-policy";
    flags.defaultProxyPlayback = false;
    usePlaybackModeStore.setState({
      selectedServer: videoServers[0]!,
      hasUserSelectedPlaybackServer: reason === "explicit",
    });
    useEpisodeStore.setState({
      selectedEpisode: {
        id: 1,
        name: "Episode",
        overview: "",
        episode_number: 1,
        air_date: "",
        still_path: null,
        runtime: null,
      },
      animeCoordsStatus: "pending",
    });
    const view = renderHook(() =>
      useHeroScrapePlayback({
        media: animeMedia,
        mediaType: "tv",
        isPlayingVideo: true,
      }),
    );
    expect(usePlaybackModeStore.getState().selectedServer.id).toBe(
      videoServers[0]!.id,
    );
    view.unmount();
    flags.iframeModeOnly = false;
    flags.defaultProxyPlayback = true;
  },
);
