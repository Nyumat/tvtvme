import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { usePlaybackResolve } from "@/hooks/use-playback-resolve";
import { createSourceLookupCache } from "@/lib/playback/source-lookup-cache";
import type { ScrapeRequester } from "@/lib/playback/provider-lookup";

type Input = { translationType: "sub" | "dub" };

describe("usePlaybackResolve audio fallback", () => {
  it("falls back from dub to sub when every provider fails the dub", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const requestScrape: ScrapeRequester = async (body) => {
      seen.push(body);
      const providerId = String(body.providerId);
      if (body.translationType === "dub") {
        return { ok: false, providerId, error: "no dub" };
      }
      return {
        ok: true,
        providerId,
        playUrl: "/api/scrape/play/abc/asset",
        maxVideoHeight: 1080,
      };
    };
    const onAllProvidersFailed = vi.fn();
    const { result } = renderHook(() =>
      usePlaybackResolve<Input>({
        mediaKeyFor: (input) => input.translationType,
        providerOrderFor: () => ["alpha", "beta"],
        providerLabels: { alpha: "Alpha", beta: "Beta" },
        buildScrapeBody: (input, providerId) => ({
          providerId,
          translationType: input.translationType,
        }),
        lookupKeyFor: (input) => input.translationType,
        lookupCache: createSourceLookupCache(),
        requestScrape,
        lookupFallbackFor: (input) =>
          input.translationType === "dub" ? { translationType: "sub" } : null,
        onAllProvidersFailed,
      }),
    );

    await act(async () => {
      result.current.startScraping({ translationType: "dub" });
    });

    await waitFor(() => expect(result.current.status).toBe("playing"));
    expect(onAllProvidersFailed).not.toHaveBeenCalled();
    expect(result.current.result?.providerId).toBe("alpha");
    expect(seen.some((body) => body.translationType === "sub")).toBe(true);
  });

  it("reports failure only when the fallback also fails", async () => {
    const requestScrape: ScrapeRequester = async (body) => ({
      ok: false,
      providerId: String(body.providerId),
      error: "nope",
    });
    const onAllProvidersFailed = vi.fn();
    const { result } = renderHook(() =>
      usePlaybackResolve<Input>({
        mediaKeyFor: (input) => input.translationType,
        providerOrderFor: () => ["alpha"],
        providerLabels: { alpha: "Alpha" },
        buildScrapeBody: (input, providerId) => ({
          providerId,
          translationType: input.translationType,
        }),
        lookupKeyFor: (input) => input.translationType,
        lookupCache: createSourceLookupCache(),
        requestScrape,
        lookupFallbackFor: (input) =>
          input.translationType === "dub" ? { translationType: "sub" } : null,
        onAllProvidersFailed,
      }),
    );

    await act(async () => {
      result.current.startScraping({ translationType: "dub" });
    });

    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(onAllProvidersFailed).toHaveBeenCalledTimes(1);
  });
});
