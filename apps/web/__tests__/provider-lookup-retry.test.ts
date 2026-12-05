import { describe, expect, it, vi } from "vitest";

import {
  createProviderLookupRunner,
  isSoloRetryableScrapeError,
  STREAM_NOT_ACCESSIBLE_ERROR,
  STREAM_PROBE_INCONCLUSIVE_ERROR,
  type ScrapeApiResponse,
  type ScrapeRequester,
} from "@/lib/playback/provider-lookup";
import type { SourceLookupItemPatch } from "@/lib/playback/source-lookup-cache";

const ok = (providerId: string): ScrapeApiResponse => ({
  ok: true,
  providerId,
  providerName: providerId,
  playUrl: `/api/scrape/play/${providerId}/asset.m3u8`,
  maxVideoHeight: 720,
  defaultAudioLang: "en",
});

describe("isSoloRetryableScrapeError", () => {
  it("retries transport failures and keeps confirmed misses terminal", () => {
    expect(
      isSoloRetryableScrapeError(
        "scrapeFetch failed for https://data.vidsrcme.ru/api.php",
      ),
    ).toBe(true);
    expect(isSoloRetryableScrapeError("Timed out")).toBe(true);
    expect(isSoloRetryableScrapeError("Request failed")).toBe(true);
    expect(isSoloRetryableScrapeError(STREAM_PROBE_INCONCLUSIVE_ERROR)).toBe(
      true,
    );
    expect(isSoloRetryableScrapeError(STREAM_NOT_ACCESSIBLE_ERROR)).toBe(false);
    expect(isSoloRetryableScrapeError("KissKH has no matching title")).toBe(
      false,
    );
    expect(isSoloRetryableScrapeError("Episode not found")).toBe(false);
    expect(isSoloRetryableScrapeError("XPass playlist path missing")).toBe(
      false,
    );
  });
});

describe("provider lookup solo retry", () => {
  it("replays a crowded-race transport failure alone before giving up", async () => {
    const calls: string[] = [];
    const requestScrape: ScrapeRequester = async (body) => {
      const providerId = String(body.providerId);
      calls.push(providerId);
      if (
        providerId === "vidsrc" &&
        calls.filter((id) => id === "vidsrc").length === 1
      ) {
        return {
          ok: false,
          providerId,
          error: "scrapeFetch failed for https://data.vidsrcme.ru/api.php",
        };
      }
      if (providerId === "kisskh") {
        return { ok: false, providerId, error: "KissKH has no matching title" };
      }
      return ok(providerId);
    };
    const patches: SourceLookupItemPatch[] = [];
    const winner = await createProviderLookupRunner({
      providerOrder: ["vidsrc", "kisskh"],
      buildBody: (providerId) => ({ providerId, mediaKind: "tmdb" }),
      requestScrape,
    })({
      signal: new AbortController().signal,
      reportItem: (patch) => patches.push(patch),
    });

    expect(winner?.providerId).toBe("vidsrc");
    expect(calls).toEqual(["vidsrc", "kisskh", "vidsrc"]);
    expect(patches).toContainEqual({
      providerId: "kisskh",
      status: "failure",
      error: "KissKH has no matching title",
    });
    expect(
      patches.filter(
        (patch) => patch.providerId === "vidsrc" && patch.status === "failure",
      ),
    ).toEqual([]);
  });

  it("does not replay a transport failure after another provider already won", async () => {
    const calls: string[] = [];
    const requestScrape: ScrapeRequester = async (body) => {
      const providerId = String(body.providerId);
      calls.push(providerId);
      if (providerId === "vidsrc") {
        return {
          ok: false,
          providerId,
          error: "scrapeFetch failed for https://data.vidsrcme.ru/api.php",
        };
      }
      return ok(providerId);
    };
    const patches: SourceLookupItemPatch[] = [];
    const winner = await createProviderLookupRunner({
      providerOrder: ["vidsrc", "vidrock"],
      buildBody: (providerId) => ({ providerId, mediaKind: "tmdb" }),
      requestScrape,
    })({
      signal: new AbortController().signal,
      reportItem: (patch) => patches.push(patch),
    });

    expect(winner?.providerId).toBe("vidrock");
    expect(calls.filter((id) => id === "vidsrc")).toEqual(["vidsrc"]);
    expect(patches.filter((patch) => patch.status === "failure")).toEqual([]);
  });

  it("does not start an inconclusive probe that has no measured height", async () => {
    let probes = 0;
    const requestScrape: ScrapeRequester = async (body) => {
      probes += 1;
      return {
        ok: false,
        providerId: String(body.providerId),
        playUrl: "https://cdn.example/video.mp4",
        error: STREAM_PROBE_INCONCLUSIVE_ERROR,
      };
    };
    const winner = await createProviderLookupRunner({
      providerOrder: ["vidlink"],
      buildBody: (providerId) => ({ providerId, mediaKind: "tmdb" }),
      requestScrape,
    })({
      signal: new AbortController().signal,
      reportItem: () => undefined,
    });

    expect(probes).toBe(1);
    expect(winner).toBeNull();
  });

  it("keeps a confirmed unplayable URL failed without a second request", async () => {
    const requestScrape = vi.fn<ScrapeRequester>(async (body) => ({
      ok: false,
      providerId: String(body.providerId),
      error: STREAM_NOT_ACCESSIBLE_ERROR,
    }));
    const patches: SourceLookupItemPatch[] = [];
    const winner = await createProviderLookupRunner({
      providerOrder: ["vidlink"],
      buildBody: (providerId) => ({ providerId, mediaKind: "tmdb" }),
      requestScrape,
    })({
      signal: new AbortController().signal,
      reportItem: (patch) => patches.push(patch),
    });

    expect(winner).toBeNull();
    expect(requestScrape).toHaveBeenCalledTimes(1);
    expect(patches).toContainEqual({
      providerId: "vidlink",
      status: "failure",
      error: STREAM_NOT_ACCESSIBLE_ERROR,
    });
  });

  it("keeps racing after an inconclusive probe until a 720p English stream arrives", async () => {
    const requestScrape: ScrapeRequester = async (body) => {
      if (body.providerId === "vidrock") {
        return {
          ok: false,
          providerId: "vidrock",
          playUrl: "https://cdn.example/movie.mp4",
          error: STREAM_PROBE_INCONCLUSIVE_ERROR,
        };
      }
      return ok("vidsrc");
    };
    const winner = await createProviderLookupRunner({
      providerOrder: ["vidsrc", "vidrock"],
      buildBody: (providerId) => ({ providerId, mediaKind: "tmdb" }),
      requestScrape,
    })({
      signal: new AbortController().signal,
      reportItem: () => undefined,
    });

    expect(winner?.providerId).toBe("vidsrc");
  });
});
