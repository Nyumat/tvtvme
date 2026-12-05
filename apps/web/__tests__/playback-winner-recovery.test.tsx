import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { usePlaybackResolve } from "@/hooks/use-playback-resolve";
import type { ScrapeRequester } from "@/lib/playback/provider-lookup";
import {
  createSourceLookupCache,
  SOURCE_LOOKUP_CACHE_TTL_MS,
} from "@/lib/playback/source-lookup-cache";

type Input = { episode: string; audio?: "dub" | "sub" };
const input: Input = { episode: "one" };
const success = (providerId: string) => ({
  ok: true,
  providerId,
  playUrl: `/api/scrape/play/${providerId}/asset`,
  maxVideoHeight: 1080,
});

function setup(requestScrape: ScrapeRequester) {
  const lookupCache = createSourceLookupCache();
  const onAllProvidersFailed = vi.fn();
  const config = {
    mediaKeyFor: (value: Input) => `${value.episode}:${value.audio ?? "sub"}`,
    episodeKeyFor: (value: Input) => value.episode,
    providerOrderFor: () => ["alpha", "beta"],
    providerLabels: { alpha: "Alpha", beta: "Beta" },
    buildScrapeBody: (value: Input, providerId: string) => ({
      mediaKind: "tmdb",
      ...value,
      providerId,
    }),
    lookupFallbackFor: (value: Input): Input | null =>
      value.audio === "dub" ? { ...value, audio: "sub" } : null,
    lookupCache,
    requestScrape,
    onAllProvidersFailed,
  };
  return {
    ...renderHook(() => usePlaybackResolve(config)),
    onAllProvidersFailed,
  };
}

describe("dead playback winner recovery", () => {
  it("tries alternatives first, then refreshes once without looping", async () => {
    const request = vi.fn<ScrapeRequester>(async (body) =>
      success(String(body.providerId)),
    );
    const { result, onAllProvidersFailed } = setup(request);
    act(() => result.current.switchToProvider(input, "alpha"));
    await waitFor(() => expect(result.current.status).toBe("playing"));
    const initialRevision = result.current.playbackRevision;

    act(() => {
      expect(result.current.recoverPlaybackFailure(input)).toBe(true);
      // Fatal + stall events can arrive in the same tick.
      expect(result.current.recoverPlaybackFailure(input)).toBe(false);
    });
    expect(result.current.manifest).toBeNull();
    await waitFor(() => expect(result.current.status).toBe("playing"));
    expect(result.current.result?.providerId).toBe("beta");
    expect(result.current.playbackRevision).toBeGreaterThan(initialRevision);

    act(() => {
      result.current.recoverPlaybackFailure(input);
    });
    await waitFor(() => expect(result.current.status).toBe("playing"));
    act(() => {
      result.current.recoverPlaybackFailure(input);
    });
    await waitFor(() => expect(result.current.status).toBe("error"));

    expect(request.mock.calls.map(([body]) => body.providerId)).toEqual([
      "alpha",
      "beta",
      "beta",
    ]);
    expect(result.current.manifest).toBeNull();
    expect(onAllProvidersFailed).toHaveBeenCalledTimes(1);
  });

  it("retries the exact manual server without reusing a discovery URL or falling back", async () => {
    let betaAvailable = false;
    const request = vi.fn<ScrapeRequester>(async (body) => {
      const provider = String(body.providerId);
      return provider === "beta" && !betaAvailable
        ? { ok: false, providerId: provider, error: "Unavailable" }
        : success(provider);
    });
    const { result, onAllProvidersFailed } = setup(request);
    act(() => result.current.startScraping(input));
    await waitFor(() =>
      expect(result.current.result?.providerId).toBe("alpha"),
    );
    request.mockClear();

    act(() => result.current.switchToProvider(input, "beta"));
    await waitFor(() => expect(result.current.status).toBe("playing"));
    expect(result.current.result?.providerId).toBe("alpha");
    expect(request.mock.calls.map(([body]) => body.providerId)).toEqual([
      "beta",
    ]);

    betaAvailable = true;
    act(() => result.current.switchToProvider(input, "beta"));
    await waitFor(() => expect(result.current.result?.providerId).toBe("beta"));
    expect(request.mock.calls.map(([body]) => body.providerId)).toEqual([
      "beta",
      "beta",
    ]);
    expect(onAllProvidersFailed).not.toHaveBeenCalled();
  });

  it("expires a prepared source and resolves fresh when playback retries it", async () => {
    const request = vi.fn<ScrapeRequester>(async (body) =>
      success(String(body.providerId)),
    );
    const { result } = setup(request);
    act(() => result.current.startScraping(input));
    await waitFor(() => expect(result.current.status).toBe("playing"));
    expect(result.current.isDiscoveryStale()).toBe(false);

    const now = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.now() + SOURCE_LOOKUP_CACHE_TTL_MS + 1);
    try {
      expect(result.current.isDiscoveryStale()).toBe(true);
      const calls = request.mock.calls.length;
      act(() => result.current.retryAllScraping(input));
      await waitFor(() => expect(result.current.status).toBe("playing"));
      expect(request.mock.calls.length).toBeGreaterThan(calls);
      expect(result.current.isDiscoveryStale()).toBe(false);
    } finally {
      now.mockRestore();
    }
  });

  it("rechecks the failed provider once when alternatives return no source", async () => {
    const request = vi.fn<ScrapeRequester>(async (body) =>
      body.providerId === "alpha"
        ? success("alpha")
        : { ok: false, error: "Unavailable" },
    );
    const { result } = setup(request);
    act(() => result.current.switchToProvider(input, "alpha"));
    await waitFor(() => expect(result.current.status).toBe("playing"));
    act(() => {
      result.current.recoverPlaybackFailure(input);
    });
    await waitFor(() => expect(result.current.status).toBe("playing"));
    expect(result.current.result?.providerId).toBe("alpha");
    expect(request.mock.calls.map(([body]) => body.providerId)).toEqual([
      "alpha",
      "beta",
      "alpha",
    ]);
  });

  it("rejects old episodes and discards recovery completion after an explicit choice", async () => {
    let finishRefresh: (() => void) | undefined;
    let betaCalls = 0;
    const request: ScrapeRequester = async (body) => {
      const providerId = String(body.providerId);
      if (providerId === "beta" && ++betaCalls === 1) {
        await new Promise<void>((resolve) => {
          finishRefresh = resolve;
        });
      }
      return success(providerId);
    };
    const { result } = setup(request);
    act(() => result.current.switchToProvider(input, "alpha"));
    await waitFor(() => expect(result.current.status).toBe("playing"));
    act(() => {
      expect(result.current.recoverPlaybackFailure({ episode: "old" })).toBe(
        false,
      );
      result.current.recoverPlaybackFailure(input);
    });
    await waitFor(() => expect(finishRefresh).toBeTypeOf("function"));
    act(() => result.current.switchToProvider(input, "beta"));
    await waitFor(() => expect(result.current.result?.providerId).toBe("beta"));
    await act(async () => {
      finishRefresh?.();
    });
    expect(result.current.result?.providerId).toBe("beta");
  });

  it("keeps the audio fallback input and excludes the failed provider during recovery", async () => {
    const request = vi.fn<ScrapeRequester>(async (body) =>
      body.audio === "dub"
        ? { ok: false, error: "no dub" }
        : success(String(body.providerId)),
    );
    const { result } = setup(request);
    act(() => result.current.startScraping({ ...input, audio: "dub" }));
    await waitFor(() =>
      expect(result.current.result?.providerId).toBe("alpha"),
    );
    request.mockClear();
    act(() => {
      result.current.recoverPlaybackFailure({ ...input, audio: "dub" });
    });
    await waitFor(() => expect(result.current.result?.providerId).toBe("beta"));
    expect(
      request.mock.calls.map(([body]) => [body.providerId, body.audio]),
    ).toEqual([["beta", "sub"]]);
  });

  it("does not let the old player's failure cancel a pending explicit provider switch", async () => {
    let release: (() => void) | undefined;
    const request: ScrapeRequester = async (body) => {
      const providerId = String(body.providerId);
      if (providerId === "beta") {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return success(providerId);
    };
    const { result } = setup(request);
    act(() => result.current.switchToProvider(input, "alpha"));
    await waitFor(() => expect(result.current.status).toBe("playing"));
    act(() => result.current.switchToProvider(input, "beta"));
    expect(result.current.status).toBe("scraping");
    expect(result.current.manifest).toBeNull();
    expect(result.current.result).toBeNull();
    expect(result.current.activeProviderId).toBe("beta");
    expect(
      result.current.items.find((item) => item.providerId === "beta")?.status,
    ).toBe("pending");
    await waitFor(() => expect(release).toBeTypeOf("function"));
    act(() => {
      expect(result.current.recoverPlaybackFailure(input)).toBe(false);
    });
    await act(async () => {
      release?.();
    });
    await waitFor(() => expect(result.current.result?.providerId).toBe("beta"));
  });

  it("resets the recovery budget for an explicit retry", async () => {
    const request = vi.fn<ScrapeRequester>(async (body) =>
      success(String(body.providerId)),
    );
    const { result } = setup(request);
    act(() => result.current.switchToProvider(input, "alpha"));
    await waitFor(() => expect(result.current.status).toBe("playing"));
    act(() => {
      result.current.recoverPlaybackFailure(input);
    });
    await waitFor(() => expect(result.current.status).toBe("playing"));
    act(() => result.current.switchToProvider(input, "alpha"));
    await waitFor(() => expect(result.current.status).toBe("playing"));
    request.mockClear();
    act(() => {
      result.current.recoverPlaybackFailure(input);
    });
    await waitFor(() => expect(result.current.status).toBe("playing"));
    expect(request.mock.calls.map(([body]) => body.providerId)).toEqual([
      "beta",
    ]);
  });
});
