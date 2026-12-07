import { describe, expect, it, vi } from "vitest";

import { TMDB_PLAYBACK_MISS_ERROR } from "@/hooks/use-scrape";
import {
  createProviderLookupRunner,
  ENGLISH_SPOKEN_AUDIO_GRACE_MS,
  type ScrapeApiResponse,
  type ScrapeRequester,
} from "@/lib/playback/provider-lookup";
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

const runLookup = (
  providerOrder: string[],
  requestScrape: ScrapeRequester,
  buildBody: (providerId: string) => Record<string, unknown> = (
    providerId,
  ) => ({
    providerId,
    mediaKind: "tmdb",
  }),
  signal = new AbortController().signal,
) =>
  createProviderLookupRunner({
    providerOrder,
    buildBody,
    requestScrape,
  })({ signal, reportItem: () => undefined });

describe("720p English play race", () => {
  it("names the movie and TV miss exactly", () => {
    expect(TMDB_PLAYBACK_MISS_ERROR).toBe("No playable source found.");
  });

  it("starts every provider at once and plays the first 720p English stream", async () => {
    vi.useFakeTimers();
    try {
      const started: string[] = [];
      const aborted: string[] = [];
      const order = ["a", "b", "c", "d", "fast-720", "slow-1080"];
      const pending = runLookup(order, (body, signal) => {
        const providerId = String(body.providerId);
        started.push(providerId);
        if (providerId === "fast-720") {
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
          }, 2_000);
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

      await vi.advanceTimersByTimeAsync(0);
      expect(started).toEqual(order);
      expect((await pending)?.providerId).toBe("fast-720");
      expect(aborted.sort()).toEqual(["a", "b", "c", "d", "slow-1080"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not let a taller non-English stream beat 720p English", async () => {
    const winner = await runLookup(
      ["french", "english"],
      async (body) => {
        const providerId = String(body.providerId);
        return playable(providerId, {
          maxVideoHeight: providerId === "french" ? 1080 : 720,
          defaultAudioLang: providerId === "french" ? "fr" : "en",
        });
      },
      (providerId) => ({
        providerId,
        mediaKind: "tmdb",
        preferredAudioLang: "en",
      }),
    );

    expect(winner?.providerId).toBe("english");
  });

  it("rejects sub-720, unlabeled, and height-unknown successes", async () => {
    const winner = await runLookup(
      ["low", "unlabeled", "unknown"],
      async (body) => {
        const providerId = String(body.providerId);
        if (providerId === "low") {
          return playable(providerId, {
            maxVideoHeight: 480,
            defaultAudioLang: "english",
          });
        }
        if (providerId === "unlabeled") {
          return playable(providerId, { defaultAudioLang: "eng" });
        }
        return playable(providerId, {
          maxVideoHeight: 0,
          audioLanguages: ["en"],
        });
      },
    );

    expect(winner).toBeNull();
  });

  it("counts a cropped 684p English stream and rejects 683p", async () => {
    const cropped = await runLookup(["crop"], async () =>
      playable("crop", { maxVideoHeight: 684, defaultAudioLang: "en" }),
    );
    expect(cropped?.providerId).toBe("crop");

    const short = await runLookup(["short"], async () =>
      playable("short", {
        maxVideoHeight: 683,
        preferredAudioLang: "en",
      }),
    );
    expect(short).toBeNull();
  });

  it("keeps an unlabeled 2160p Direct fallback when the proxy audio differs", async () => {
    const winner = await runLookup(
      ["direct", "english"],
      async (body) => {
        const providerId = String(body.providerId);
        if (providerId === "english") {
          return playable(providerId, {
            maxVideoHeight: 720,
            defaultAudioLang: "en",
          });
        }
        return playable(providerId, {
          qualities: [
            { label: "2160p", url: "https://cdn.example/direct.mkv" },
          ],
        });
      },
      (providerId) => ({
        providerId,
        mediaKind: "tmdb",
        preferredAudioLang: "ja",
      }),
    );
    expect(winner?.providerId).toBe("direct");
  });

  it("starts a 720p file that never names its audio", async () => {
    const winner = await runLookup(
      ["silent"],
      async () => playable("silent", { maxVideoHeight: 2160 }),
      (providerId) => ({
        providerId,
        mediaKind: "tmdb",
        preferredAudioLang: "en",
      }),
    );
    expect(winner?.providerId).toBe("silent");
  });

  it("does not require English subtitles", async () => {
    const winner = await runLookup(["bare"], async () =>
      playable("bare", {
        maxVideoHeight: 720,
        defaultAudioLang: "en",
        subtitles: [],
      }),
    );
    expect(winner?.providerId).toBe("bare");
  });

  it("does not keep a sub-720 stream when the lookup budget ends", async () => {
    vi.useFakeTimers();
    try {
      const pending = runLookup(["low", "hang"], (body, signal) => {
        const providerId = String(body.providerId);
        if (providerId === "low") {
          return Promise.resolve(
            playable(providerId, {
              maxVideoHeight: 480,
              defaultAudioLang: "en",
            }),
          );
        }
        return new Promise((resolve) => {
          signal.addEventListener("abort", () => resolve({ ok: false }), {
            once: true,
          });
        });
      });
      await vi.advanceTimersByTimeAsync(SCRAPE_LOOKUP_TIMEOUT_MS);
      expect(await pending).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not accept a sub-720 solo retry", async () => {
    let calls = 0;
    const winner = await runLookup(["flaky"], async () => {
      calls += 1;
      if (calls === 1) {
        return {
          ok: false,
          providerId: "flaky",
          error: "scrapeFetch failed for https://example.test/api",
        };
      }
      return playable("flaky", { maxVideoHeight: 480, defaultAudioLang: "en" });
    });
    expect(calls).toBe(2);
    expect(winner).toBeNull();
  });

  it("matches anime sub audio instead of forcing an English dub", async () => {
    const englishOnly = await runLookup(
      ["dub"],
      async () =>
        playable("dub", { maxVideoHeight: 1080, defaultAudioLang: "en" }),
      (providerId) => ({
        providerId,
        mediaKind: "tmdb",
        preferredAudioLang: "jpn",
      }),
    );
    expect(englishOnly).toBeNull();

    const japanese = await runLookup(
      ["dub", "sub"],
      async (body) => {
        const providerId = String(body.providerId);
        return playable(providerId, {
          maxVideoHeight: providerId === "dub" ? 1080 : 720,
          defaultAudioLang: providerId === "dub" ? "en" : "jpn",
        });
      },
      (providerId) => ({
        providerId,
        mediaKind: "tmdb",
        preferredAudioLang: "jpn",
      }),
    );
    expect(japanese?.providerId).toBe("sub");
  });

  it("keeps a 720p anime catalog stream that is not English", async () => {
    const winner = await runLookup(
      ["sub"],
      async () =>
        playable("sub", { maxVideoHeight: 720, defaultAudioLang: "ja" }),
      (providerId) => ({
        providerId,
        mediaKind: "anime",
        translationType: "sub",
      }),
    );
    expect(winner?.providerId).toBe("sub");

    const dubbed = await runLookup(
      ["dub"],
      async () =>
        playable("dub", { maxVideoHeight: 1080, defaultAudioLang: "en" }),
      (providerId) => ({
        providerId,
        mediaKind: "anime",
        translationType: "sub",
      }),
    );
    expect(dubbed).toBeNull();

    const low = await runLookup(
      ["low"],
      async () => playable("low", { maxVideoHeight: 480 }),
      (providerId) => ({
        providerId,
        mediaKind: "anime",
        translationType: "sub",
      }),
    );
    expect(low).toBeNull();
  });

  it("does not treat the requested language stamp as the probed audio", async () => {
    const winner = await runLookup(
      ["french"],
      async () =>
        playable("french", { maxVideoHeight: 1080, defaultAudioLang: "fr" }),
      (providerId) => ({
        providerId,
        mediaKind: "tmdb",
        preferredAudioLang: "en",
      }),
    );
    expect(winner?.providerId).toBe("french");
    expect(winner?.payload.defaultAudioLang).toBe("fr");
  });

  it("plays an English tag ahead of a faster file in another language", async () => {
    vi.useFakeTimers();
    try {
      const pending = runLookup(
        ["direct", "vidzee"],
        (body, signal) => {
          const providerId = String(body.providerId);
          const delay = providerId === "vidzee" ? 500 : 40;
          return new Promise((resolve) => {
            const timer = setTimeout(() => {
              resolve(
                playable(providerId, {
                  maxVideoHeight: 1080,
                  defaultAudioLang: providerId === "vidzee" ? "en" : "ja",
                }),
              );
            }, delay);
            signal.addEventListener(
              "abort",
              () => {
                clearTimeout(timer);
                resolve({ ok: false, providerId });
              },
              { once: true },
            );
          });
        },
        (providerId) => ({
          providerId,
          mediaKind: "tmdb",
          preferredAudioLang: "en",
        }),
      );
      await vi.advanceTimersByTimeAsync(500);
      expect((await pending)?.providerId).toBe("vidzee");
    } finally {
      vi.useRealTimers();
    }
  });

  it("prefers a measured unlabeled file over an unmeasured url", async () => {
    const winner = await runLookup(
      ["vidlink", "cineruv"],
      async (body) => {
        const providerId = String(body.providerId);
        if (providerId === "cineruv") {
          return playable(providerId, { maxVideoHeight: 720 });
        }
        return playable(providerId);
      },
      (providerId) => ({
        providerId,
        mediaKind: "tmdb",
        preferredAudioLang: "en",
      }),
    );
    expect(winner?.providerId).toBe("cineruv");
  });

  it("plays an unmeasured stream when every measured one misses", async () => {
    const winner = await runLookup(
      ["low", "vidlink"],
      async (body) => {
        const providerId = String(body.providerId);
        if (providerId === "low") {
          return playable(providerId, {
            maxVideoHeight: 480,
            defaultAudioLang: "en",
          });
        }
        return playable(providerId, { defaultAudioLang: "en" });
      },
      (providerId) => ({
        providerId,
        mediaKind: "tmdb",
        preferredAudioLang: "en",
      }),
    );
    expect(winner?.providerId).toBe("vidlink");
  });

  it("keeps an unmeasured stream behind a slower measured 720p file", async () => {
    vi.useFakeTimers();
    try {
      const pending = runLookup(
        ["vidlink", "cineruv"],
        (body, signal) => {
          const providerId = String(body.providerId);
          const delay = providerId === "cineruv" ? 10_000 : 50;
          return new Promise((resolve) => {
            const timer = setTimeout(() => {
              resolve(
                playable(providerId, {
                  ...(providerId === "cineruv"
                    ? { maxVideoHeight: 1080, defaultAudioLang: "en" }
                    : {}),
                }),
              );
            }, delay);
            signal.addEventListener(
              "abort",
              () => {
                clearTimeout(timer);
                resolve({ ok: false, providerId });
              },
              { once: true },
            );
          });
        },
        (providerId) => ({
          providerId,
          mediaKind: "tmdb",
          preferredAudioLang: "en",
        }),
      );
      await vi.advanceTimersByTimeAsync(8_000);
      let settled = false;
      void pending.then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(2_000);
      expect((await pending)?.providerId).toBe("cineruv");
    } finally {
      vi.useRealTimers();
    }
  });

  it("plays a labeled non-English file when nothing else is playable", async () => {
    const winner = await runLookup(
      ["direct"],
      async () =>
        playable("direct", {
          maxVideoHeight: 1080,
          defaultAudioLang: "ja",
          directFileName: "Spirited.Away.2001.1080p.BluRay.mkv",
          directStreamName: "Spirited.Away.2001.1080p.BluRay.mkv",
        }),
      (providerId) => ({
        providerId,
        mediaKind: "tmdb",
        preferredAudioLang: "en",
      }),
    );
    expect(winner?.providerId).toBe("direct");
    expect(winner?.payload.defaultAudioLang).toBe("ja");
  });

  it("skips a UHD HDR Direct file and plays a proved 1080p proxy", async () => {
    const winner = await runLookup(
      ["direct", "cineruv"],
      async (body) => {
        const providerId = String(body.providerId);
        if (providerId === "direct") {
          return playable(providerId, {
            streamKind: "mp4",
            qualities: [{ label: "2160p", url: "https://cdn.example/uhd" }],
            directPlayback: "extended",
            directStreamName: "Your Name (2016 Blu-Ray) UHD HDR.mkv",
            directFileName: "Your Name (2016 Blu-Ray) UHD HDR.mkv",
          });
        }
        return playable(providerId, { maxVideoHeight: 1080 });
      },
      (providerId) => ({
        providerId,
        mediaKind: "tmdb",
        preferredAudioLang: "ja",
      }),
    );
    expect(winner?.providerId).toBe("cineruv");
  });

  it("waits for an English tag instead of the first unlabeled 720p stream", async () => {
    vi.useFakeTimers();
    try {
      const pending = runLookup(
        ["cineruv", "vidrock"],
        (body, signal) => {
          const providerId = String(body.providerId);
          const delay = providerId === "vidrock" ? 4_300 : 1_000;
          return new Promise((resolve) => {
            const timer = setTimeout(() => {
              resolve(
                playable(providerId, {
                  maxVideoHeight: 720,
                  ...(providerId === "vidrock"
                    ? {
                        defaultAudioLang: "en",
                        audioVersions: [
                          {
                            lang: "en",
                            label: "English",
                            url: "https://cdn.example/en.m3u8",
                          },
                          {
                            lang: "hi",
                            label: "Hindi",
                            url: "https://cdn.example/hi.m3u8",
                          },
                        ],
                      }
                    : {}),
                }),
              );
            }, delay);
            signal.addEventListener(
              "abort",
              () => {
                clearTimeout(timer);
                resolve({ ok: false, providerId });
              },
              { once: true },
            );
          });
        },
        (providerId) => ({
          providerId,
          mediaKind: "tmdb",
          preferredAudioLang: "en",
        }),
      );

      await vi.advanceTimersByTimeAsync(1_000);
      let settled = false;
      void pending.then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(3_300);
      expect((await pending)?.providerId).toBe("vidrock");
      expect((await pending)?.payload.defaultAudioLang).toBe("en");
    } finally {
      vi.useRealTimers();
    }
  });

  it("plays an unlabeled 720p stream when no English tag arrives", async () => {
    vi.useFakeTimers();
    try {
      const pending = runLookup(
        ["cineruv", "slow"],
        (body, signal) => {
          const providerId = String(body.providerId);
          if (providerId === "cineruv") {
            return new Promise((resolve) => {
              setTimeout(
                () => resolve(playable(providerId, { maxVideoHeight: 720 })),
                100,
              );
            });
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
      );

      await vi.advanceTimersByTimeAsync(100 + ENGLISH_SPOKEN_AUDIO_GRACE_MS);
      expect((await pending)?.providerId).toBe("cineruv");
    } finally {
      vi.useRealTimers();
    }
  });

  it("scores a faster measured Direct file with the English proxies", async () => {
    const winner = await runLookup(
      ["direct", "cineruv"],
      async (body) => {
        const providerId = String(body.providerId);
        if (providerId === "direct") {
          return playable(providerId, {
            streamKind: "mp4",
            directPlayback: "extended",
            directStreamName: "Over.the.Garden.Wall.S01E02.1080p.H.264.mkv",
            directFileName: "Over.the.Garden.Wall.S01E02.1080p.H.264.mkv",
          });
        }
        await new Promise((resolve) => setTimeout(resolve, 30));
        return playable(providerId, { maxVideoHeight: 720 });
      },
      (providerId) => ({
        providerId,
        mediaKind: "tmdb",
        preferredAudioLang: "en",
      }),
    );
    expect(winner?.providerId).toBe("direct");
  });

  it("settles the proxy race while Direct discovery is still pending", async () => {
    const cancelled = vi.fn();
    const winner = await runLookup(["direct", "cineruv"], (body, signal) => {
      const providerId = String(body.providerId);
      if (providerId !== "direct") {
        return Promise.resolve(playable(providerId, { maxVideoHeight: 720 }));
      }
      return new Promise((resolve) => {
        signal.addEventListener(
          "abort",
          () => {
            cancelled();
            resolve({ ok: false, providerId });
          },
          { once: true },
        );
      });
    });
    expect(winner?.providerId).toBe("cineruv");
    expect(cancelled).toHaveBeenCalledOnce();
  });
});
