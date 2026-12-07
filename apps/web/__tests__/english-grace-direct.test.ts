import { describe, expect, it, vi } from "vitest";

import {
  createProviderLookupRunner,
  ENGLISH_SPOKEN_AUDIO_GRACE_MS,
  scrapeAudioMatch,
  type ScrapeApiResponse,
  type ScrapeRequester,
} from "@/lib/playback/provider-lookup";
import type { ScrapePlaybackPayload } from "@/lib/playback/to-playable-manifest";
import { SCRAPE_LOOKUP_TIMEOUT_MS } from "@/lib/scrape/provider-race";

const playable = (
  providerId: string,
  extra: Partial<ScrapeApiResponse> = {},
): ScrapeApiResponse => ({
  ok: true,
  providerId,
  providerName: providerId,
  playUrl: `https://cdn.example/${providerId}.m3u8`,
  streamKind: "hls",
  ...extra,
});

const payload = (
  extra: Partial<ScrapePlaybackPayload>,
): ScrapePlaybackPayload => ({
  providerId: "proxy",
  providerName: "proxy",
  playUrl: "https://cdn.example/proxy.m3u8",
  ...extra,
});

const runLookup = (
  providerOrder: string[],
  requestScrape: ScrapeRequester,
  buildBody: (providerId: string) => Record<string, unknown> = (
    providerId,
  ) => ({
    providerId,
    mediaKind: "tmdb",
    preferredAudioLang: "en",
  }),
  signal = new AbortController().signal,
) =>
  createProviderLookupRunner({
    providerOrder,
    buildBody,
    requestScrape,
  })({ signal, reportItem: () => undefined });

describe("scrapeAudioMatch", () => {
  it("ignores an unparsed default label when another spoken code exists", () => {
    expect(
      scrapeAudioMatch(
        payload({ defaultAudioLang: "original", audioLanguages: ["hi"] }),
        "en",
      ),
    ).toBe("different");
    expect(
      scrapeAudioMatch(
        payload({
          defaultAudioLang: "original",
          audioVersions: [
            {
              lang: "en",
              label: "English",
              url: "https://cdn.example/en.m3u8",
            },
          ],
        }),
        "en",
      ),
    ).toBe("matched");
    expect(
      scrapeAudioMatch(payload({ defaultAudioLang: "original" }), "en"),
    ).toBe("unknown");
  });
});

describe("English grace includes Direct", () => {
  it("does not let a French proxy cancel an English Direct file inside the grace", async () => {
    vi.useFakeTimers();
    try {
      const aborted: string[] = [];
      const pending = runLookup(["cineruv", "direct"], (body, signal) => {
        const providerId = String(body.providerId);
        const delay = providerId === "cineruv" ? 40 : 2_000;
        return new Promise((resolve) => {
          const timer = setTimeout(() => {
            resolve(
              playable(providerId, {
                maxVideoHeight: 1080,
                defaultAudioLang: providerId === "direct" ? "en" : "fr",
                ...(providerId === "direct"
                  ? {
                      directStreamName: "Title.2020.1080p.WEB.x264.mkv",
                      directFileName: "Title.2020.1080p.WEB.x264.mkv",
                    }
                  : {}),
              }),
            );
          }, delay);
          signal.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              aborted.push(providerId);
              resolve({ ok: false, providerId });
            },
            { once: true },
          );
        });
      });

      await vi.advanceTimersByTimeAsync(40);
      let settled = false;
      void pending.then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toBe(false);
      expect(aborted).not.toContain("direct");
      await vi.advanceTimersByTimeAsync(2_000);
      expect((await pending)?.providerId).toBe("direct");
      expect(2_000).toBeLessThan(ENGLISH_SPOKEN_AUDIO_GRACE_MS);
    } finally {
      vi.useRealTimers();
    }
  });

  it("settles a measured English stream without waiting out the grace", async () => {
    vi.useFakeTimers();
    try {
      const pending = runLookup(["cineruv", "direct"], (body, signal) => {
        const providerId = String(body.providerId);
        if (providerId === "cineruv") {
          return Promise.resolve(
            playable(providerId, {
              maxVideoHeight: 720,
              defaultAudioLang: "en",
            }),
          );
        }
        return new Promise((resolve) => {
          const timer = setTimeout(() => {
            resolve(
              playable(providerId, {
                maxVideoHeight: 1080,
                defaultAudioLang: "en",
              }),
            );
          }, ENGLISH_SPOKEN_AUDIO_GRACE_MS);
          signal.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              resolve({ ok: false, providerId });
            },
            { once: true },
          );
        });
      });
      await vi.advanceTimersByTimeAsync(0);
      expect((await pending)?.providerId).toBe("cineruv");
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns the kept winner when the caller aborts at the lookup cap", async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const pending = runLookup(
        ["french", "hang"],
        (body, signal) => {
          const providerId = String(body.providerId);
          if (providerId === "french") {
            return Promise.resolve(
              playable(providerId, {
                maxVideoHeight: 1080,
                defaultAudioLang: "fr",
              }),
            );
          }
          return new Promise((resolve) => {
            signal.addEventListener(
              "abort",
              () => resolve({ ok: false, providerId }),
              { once: true },
            );
          });
        },
        (providerId) => ({
          providerId,
          mediaKind: "tmdb",
          preferredAudioLang: "en",
        }),
        controller.signal,
      );
      await vi.advanceTimersByTimeAsync(0);
      controller.abort();
      await vi.advanceTimersByTimeAsync(SCRAPE_LOOKUP_TIMEOUT_MS);
      expect((await pending)?.providerId).toBe("french");
    } finally {
      vi.useRealTimers();
    }
  });
});
