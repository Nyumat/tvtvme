import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { usePlaybackResolve } from "@/hooks/use-playback-resolve";
import { deriveSourcePlaybackState } from "@/lib/playback/derive-source-playback-state";
import { SCRAPE_START_FAILURE_MESSAGE } from "@/lib/playback/playbackStart";
import type { ScrapeRequester } from "@/lib/playback/provider-lookup";
import { createSourceLookupCache } from "@/lib/playback/source-lookup-cache";

type Input = { id: string };

const resolveConfig = (requestScrape: ScrapeRequester) => ({
  mediaKeyFor: (input: Input) => input.id,
  providerOrderFor: () => ["alpha"],
  providerLabels: { alpha: "Alpha" },
  buildScrapeBody: (input: Input, providerId: string) => ({
    providerId,
    id: input.id,
  }),
  lookupKeyFor: (input: Input) => input.id,
  lookupCache: createSourceLookupCache(),
  requestScrape,
});

describe("reportPlaybackFailure", () => {
  it("clears a bound stream so the hero leaves Starting playback", async () => {
    const requestScrape: ScrapeRequester = async (body) => ({
      ok: true,
      providerId: String(body.providerId),
      playUrl: "/api/scrape/play/abc/asset",
      maxVideoHeight: 1080,
    });
    const { result } = renderHook(() =>
      usePlaybackResolve<Input>(resolveConfig(requestScrape)),
    );

    await act(async () => {
      result.current.startScraping({ id: "title" });
    });
    await waitFor(() => expect(result.current.status).toBe("playing"));
    expect(result.current.manifest).not.toBeNull();

    const starting = deriveSourcePlaybackState({
      isDirectMode: false,
      scrapeStatus: result.current.status,
      hasManifest: Boolean(result.current.manifest),
      mediaReady: false,
      stillWaiting: false,
      elapsedMs: 0,
      sources: [],
      error: result.current.error,
    });
    expect(starting?.phase).toBe("starting");

    act(() => {
      result.current.reportPlaybackFailure(SCRAPE_START_FAILURE_MESSAGE);
    });

    expect(result.current.status).toBe("error");
    expect(result.current.error).toBe(SCRAPE_START_FAILURE_MESSAGE);
    expect(result.current.result).toBeNull();
    expect(result.current.manifest).toBeNull();

    const failed = deriveSourcePlaybackState({
      isDirectMode: false,
      scrapeStatus: result.current.status,
      hasManifest: Boolean(result.current.manifest),
      mediaReady: false,
      stillWaiting: false,
      elapsedMs: 0,
      sources: [],
      error: result.current.error,
    });
    expect(failed?.phase).toBe("error");
    if (failed?.phase === "error") {
      expect(failed.failure.message).toBe(SCRAPE_START_FAILURE_MESSAGE);
    }
  });

  it("ignores a lookup that finishes after the start failure", async () => {
    let release = () => {
      // Replaced once the scrape request is waiting.
    };
    const requestScrape: ScrapeRequester = (body) =>
      new Promise((resolve) => {
        release = () => {
          resolve({
            ok: true,
            providerId: String(body.providerId),
            playUrl: "/api/scrape/play/abc/asset",
            maxVideoHeight: 1080,
          });
        };
      });
    const { result } = renderHook(() =>
      usePlaybackResolve<Input>(resolveConfig(requestScrape)),
    );

    act(() => {
      result.current.startScraping({ id: "title" });
    });
    await waitFor(() => expect(result.current.status).toBe("scraping"));

    act(() => {
      result.current.reportPlaybackFailure(SCRAPE_START_FAILURE_MESSAGE);
    });
    expect(result.current.status).toBe("error");

    await act(async () => {
      release();
      await Promise.resolve();
    });

    expect(result.current.status).toBe("error");
    expect(result.current.result).toBeNull();
    expect(result.current.manifest).toBeNull();
  });
});
