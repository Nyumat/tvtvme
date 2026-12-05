import { expect, it } from "vitest";
import {
  createProviderLookupRunner,
  type ScrapeRequester,
} from "@/lib/playback/provider-lookup";

it("starts every provider immediately and cancels the rest on the first 720p English stream", async () => {
  const controller = new AbortController();
  const started: string[] = [];
  const cancelled: string[] = [];
  const requestScrape: ScrapeRequester = (body, signal) => {
    const providerId = String(body.providerId);
    started.push(providerId);
    if (providerId === "vidrock") {
      return Promise.resolve({
        ok: true,
        providerId,
        playUrl: "/api/scrape/play/test/asset.m3u8",
        maxVideoHeight: 720,
        defaultAudioLang: "en",
      });
    }
    return new Promise((_resolve, reject) =>
      signal.addEventListener(
        "abort",
        () => {
          cancelled.push(providerId);
          reject(new DOMException("Aborted", "AbortError"));
        },
        { once: true },
      ),
    );
  };
  const running = createProviderLookupRunner({
    providerOrder: ["bingr", "vidsrc", "2embed", "vidrock", "vidlink"],
    buildBody: (providerId) => ({ providerId, mediaKind: "tmdb" }),
    requestScrape,
  })({ signal: controller.signal, reportItem: () => undefined });
  try {
    await Promise.resolve();
    expect(started).toEqual([
      "bingr",
      "vidsrc",
      "2embed",
      "vidrock",
      "vidlink",
    ]);
    expect((await running)?.providerId).toBe("vidrock");
    expect(cancelled.sort()).toEqual(["2embed", "bingr", "vidlink", "vidsrc"]);
  } finally {
    controller.abort();
    await running;
  }
});

it("picks requested English audio over an earlier 1080p French source", async () => {
  const requestScrape: ScrapeRequester = async ({ providerId }) => ({
    ok: true,
    providerId: String(providerId),
    playUrl: "/api/scrape/play/test/asset.m3u8",
    maxVideoHeight: providerId === "bingr" ? 1080 : 720,
    defaultAudioLang: providerId === "bingr" ? "fr" : "en",
  });
  const winner = await createProviderLookupRunner({
    providerOrder: ["bingr", "vidrock"],
    buildBody: (providerId) => ({
      providerId,
      mediaKind: "tmdb",
      preferredAudioLang: "en",
    }),
    requestScrape,
  })({ signal: new AbortController().signal, reportItem: () => undefined });
  expect(winner?.providerId).toBe("vidrock");
});
