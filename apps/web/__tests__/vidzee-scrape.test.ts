// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import * as scrapeHttp from "@/lib/scrape/fetch";
import { scrapeProvider } from "@/lib/scrape";
import {
  buildVidzeeStreamsUrl,
  parseVidzeeStream,
  scrapeVidzee,
} from "@/lib/scrape/providers/vidzee";

const english720 = {
  language: "English",
  url: "https://img1.hscow.com/hls/78164859/720/index.m3u8?Expires=1",
  headers: { Referer: "https://player.vidzee.wtf/" },
};

describe("vidzee", () => {
  it("asks only for the English server and leaves the WASM flag off", () => {
    expect(buildVidzeeStreamsUrl({ mediaType: "movie", tmdbId: 550 })).toBe(
      "https://core.vidzee.wtf/streams/movie/550?s=v6%3AEnglish",
    );
    expect(
      buildVidzeeStreamsUrl({
        mediaType: "tv",
        tmdbId: 42009,
        seasonNumber: 3,
        episodeNumber: 1,
      }),
    ).toBe("https://core.vidzee.wtf/streams/tv/42009/3/1?s=v6%3AEnglish");
    expect(
      buildVidzeeStreamsUrl({ mediaType: "tv", tmdbId: 42009 }),
    ).toBeNull();
    expect(
      buildVidzeeStreamsUrl({ mediaType: "movie", tmdbId: 550 }),
    ).not.toContain("e=1");
  });

  it("stamps height and English from the labeled file", () => {
    expect(parseVidzeeStream(english720)).toMatchObject({
      maxVideoHeight: 720,
      audioLanguages: ["en"],
      referer: "https://player.vidzee.wtf/",
    });
  });

  it("rejects the PNG decoy, Hindi, and a short rendition", () => {
    expect(
      parseVidzeeStream({
        language: "English",
        url: "https://peak.vercetti.org/movie/x/1080/index.m3u8",
      }),
    ).toEqual({ error: "Vidzee returned a decoy playlist" });
    expect(
      parseVidzeeStream({
        language: "English",
        url: "https://vercetti.org/movie/x/bigtits.m3u8",
      }),
    ).toEqual({ error: "Vidzee returned a decoy playlist" });
    expect(
      parseVidzeeStream({
        language: "English",
        url: "https://cdn.example/hls/1/1080/bigtits.m3u8",
      }),
    ).toEqual({ error: "Vidzee returned a decoy playlist" });
    expect(
      parseVidzeeStream({
        language: "English",
        url: "https://bigtits.example/720/index.m3u8",
      }),
    ).toEqual({ error: "Vidzee returned a decoy playlist" });
    expect(
      parseVidzeeStream({
        language: "Hindi",
        url: "https://img1.hscow.com/hls/1/720/index.m3u8",
      }),
    ).toEqual({ error: "Vidzee stream is not English" });
    expect(
      parseVidzeeStream({
        language: "English",
        url: "https://img1.hscow.com/hls/1/480/index.m3u8",
      }),
    ).toEqual({ error: "Vidzee stream is below 720p" });
  });

  it("returns the stamped file from the JSON body", async () => {
    const fetchMock = vi
      .spyOn(scrapeHttp, "scrapeFetch")
      .mockResolvedValue(Response.json(english720));
    try {
      const result = await scrapeVidzee({ mediaType: "movie", tmdbId: 550 });
      expect(result).toMatchObject({
        ok: true,
        providerId: "vidzee",
        maxVideoHeight: 720,
        audioLanguages: ["en"],
        defaultAudioLang: "en",
        qualities: [
          {
            label: "720p",
            url: english720.url,
            referer: "https://player.vidzee.wtf/",
          },
        ],
      });
      expect(fetchMock).toHaveBeenCalledWith(
        "https://core.vidzee.wtf/streams/movie/550?s=v6%3AEnglish",
        expect.objectContaining({ timeoutMs: 8_000, retryAttempts: 1 }),
      );
      const requested = String(fetchMock.mock.calls[0]?.[0]);
      expect(requested).not.toContain("e=1");
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("returns a short error on HTTP failure, bad JSON, or a throw", async () => {
    const fetchMock = vi.spyOn(scrapeHttp, "scrapeFetch");
    try {
      fetchMock.mockResolvedValueOnce(new Response("nope", { status: 502 }));
      await expect(
        scrapeVidzee({ mediaType: "movie", tmdbId: 550 }),
      ).resolves.toMatchObject({
        ok: false,
        error: "Vidzee API failed (502)",
      });

      fetchMock.mockResolvedValueOnce(
        new Response("not-json", {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
      await expect(
        scrapeVidzee({ mediaType: "movie", tmdbId: 550 }),
      ).resolves.toMatchObject({
        ok: false,
        error: "Vidzee returned invalid JSON",
      });

      fetchMock.mockRejectedValueOnce(new Error("network down"));
      await expect(
        scrapeVidzee({ mediaType: "movie", tmdbId: 550 }),
      ).resolves.toEqual({
        ok: false,
        providerId: "vidzee",
        error: "network down",
      });
    } finally {
      fetchMock.mockRestore();
    }
  });
});

describe.runIf(process.env.VIDZEE_LIVE === "1")("vidzee live", () => {
  const cases = [
    {
      label: "movie",
      input: { mediaType: "movie" as const, tmdbId: 550 },
      ok: true,
    },
    {
      label: "tv",
      input: {
        mediaType: "tv" as const,
        tmdbId: 42009,
        seasonNumber: 3,
        episodeNumber: 1,
      },
      ok: true,
    },
    {
      label: "anime movie",
      input: { mediaType: "movie" as const, tmdbId: 129 },
      ok: true,
    },
    {
      label: "anime series",
      input: {
        mediaType: "tv" as const,
        tmdbId: 1429,
        seasonNumber: 1,
        episodeNumber: 1,
      },
      ok: true,
    },
    {
      label: "anime movie without English",
      input: { mediaType: "movie" as const, tmdbId: 372058 },
      ok: false,
    },
    {
      label: "missing tv episode",
      input: {
        mediaType: "tv" as const,
        tmdbId: 61617,
        seasonNumber: 1,
        episodeNumber: 2,
      },
      ok: false,
    },
  ];

  it.each(cases)(
    "$label",
    async ({ input, ok }) => {
      const result = await scrapeProvider("vidzee", input);
      expect(result.ok).toBe(ok);
      if (result.ok) {
        expect(result.maxVideoHeight).toBeGreaterThanOrEqual(720);
        expect(result.audioLanguages).toEqual(["en"]);
        expect(result.streamUrl).toMatch(/\/(?:720|1080|2160)\//);
      }
    },
    30_000,
  );
});
