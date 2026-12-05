import { describe, expect, it, vi } from "vitest";

import * as scrapeHttp from "@/lib/scrape/fetch";
import * as playbackProbe from "@/lib/scrape/playback-probe";
import {
  buildVidsrcMirrorApiUrl,
  parseVidsrcMirrorBody,
} from "@/lib/scrape/providers/vidsrc-mirror";
import {
  applyVidsrcStreamToken,
  buildVidsrcDiscoveryUrl,
  buildVidsrcGenerateUrl,
  buildVidsrcShellReferer,
  buildVidsrcStreamApiUrl,
  collectVidsrcStreamUrlCandidates,
  extractIframeSrc,
  extractVidsrcApiToken,
  parseVidsrcTokenResponse,
  scrapeVidSrc,
  vidsrcPlayerUrlFromDiscoverySrc,
} from "@/lib/scrape/providers/vidsrc";

const sampleEmbedHtml = `
<iframe id="player_iframe" src="//cloudorchestranova.com/rcp/abc123" frameborder="0"></iframe>
`;

const sampleNewEmbedHtml = `
<iframe id="player_iframe"
        src="https://cloudorchestranova.com/embed/movie/550?vs=abcToken"
        allow="autoplay; fullscreen"></iframe>
`;

describe("vidsrc scrape helpers", () => {
  it("reports browser verification when the player omits the API token", async () => {
    const fetchText = vi.spyOn(scrapeHttp, "scrapeFetchText");
    try {
      fetchText
        .mockResolvedValueOnce({
          status: 200,
          text: '{"src":"https://stellarconductornexus.com/embed/movie/550"}',
        })
        .mockResolvedValueOnce({
          status: 200,
          text: '<script>window.CONFIG = {"apiToken":"","turnstile":true};</script>',
        });

      expect(await scrapeVidSrc({ mediaType: "movie", tmdbId: 550 })).toEqual({
        ok: false,
        providerId: "vidsrc",
        error: "VidSrc requires browser verification",
      });
      expect(fetchText).toHaveBeenCalledTimes(2);
    } finally {
      fetchText.mockRestore();
    }
  });
  it("reports browser verification when the player shows the CST captcha gate", async () => {
    const fetchText = vi.spyOn(scrapeHttp, "scrapeFetchText");
    try {
      fetchText
        .mockResolvedValueOnce({
          status: 200,
          text: '{"src":"https://stellarconductornexus.com/embed/tv/1396?vs=abc"}',
        })
        .mockResolvedValueOnce({
          status: 200,
          text: '<script>window.CONFIG = {"cstCaptcha":true,"gateReason":"banned","apiToken":"","gateTicket":"abc.def"};</script>',
        });

      expect(
        await scrapeVidSrc({
          mediaType: "tv",
          tmdbId: 1396,
          seasonNumber: 1,
          episodeNumber: 1,
        }),
      ).toEqual({
        ok: false,
        providerId: "vidsrc",
        error: "VidSrc requires browser verification",
      });
    } finally {
      fetchText.mockRestore();
    }
  });
  it("forwards the player api token to generate.php and the refresh metadata", async () => {
    const fetchText = vi.spyOn(scrapeHttp, "scrapeFetchText");
    const probe = vi
      .spyOn(playbackProbe, "probeScrapePlaybackPath")
      .mockResolvedValue(true);
    try {
      fetchText
        .mockResolvedValueOnce({
          status: 200,
          text: '{"src":"https://stellarconductornexus.com/embed/movie/550?vs=abc"}',
        })
        .mockResolvedValueOnce({
          status: 200,
          text: '<script>window.CONFIG = {"apiToken":"eyJhcGkiOjF9.player-sig"};</script>',
        })
        .mockResolvedValueOnce({
          status: 200,
          text: '{"status_code":"200","data":{"stream_urls":["https://nectarandnectary.space/pl/abc/master.m3u8"]}}',
        })
        .mockResolvedValueOnce({ status: 200, text: "eyJjwt.segment-sig" });

      const result = await scrapeVidSrc({ mediaType: "movie", tmdbId: 550 });

      expect(fetchText.mock.calls[3]?.[0]).toBe(
        "https://nectarandnectary.space/generate.php?api_token=eyJhcGkiOjF9.player-sig",
      );
      expect(result).toMatchObject({
        ok: true,
        providerId: "vidsrc",
        streamUrl:
          "https://nectarandnectary.space/pl/abc/master.m3u8?token=eyJjwt.segment-sig",
        validated: true,
        playbackRefresh: {
          providerId: "vidsrc",
          tokenHost: "nectarandnectary.space",
          apiToken: "eyJhcGkiOjF9.player-sig",
        },
      });
    } finally {
      fetchText.mockRestore();
      probe.mockRestore();
    }
  });

  it("builds generate.php urls with and without the api token", () => {
    expect(buildVidsrcGenerateUrl("cdn.example.space")).toBe(
      "https://cdn.example.space/generate.php",
    );
    expect(buildVidsrcGenerateUrl("cdn.example.space", "a+b/c")).toBe(
      "https://cdn.example.space/generate.php?api_token=a%2Bb%2Fc",
    );
  });

  it("extracts player_iframe src from embed HTML", () => {
    expect(extractIframeSrc(sampleEmbedHtml)).toBe(
      "https://cloudorchestranova.com/rcp/abc123",
    );
  });

  it("extracts the new /embed/movie iframe src", () => {
    expect(extractIframeSrc(sampleNewEmbedHtml)).toBe(
      "https://cloudorchestranova.com/embed/movie/550?vs=abcToken",
    );
  });

  it("builds the data.vidsrc.sh stream API urls", () => {
    expect(buildVidsrcStreamApiUrl({ mediaType: "movie", tmdbId: 550 })).toBe(
      "https://data.vidsrc.sh/api.php?type=movie&tmdb=550&stream_urls",
    );
    expect(
      buildVidsrcStreamApiUrl(
        {
          mediaType: "tv",
          tmdbId: 1396,
          seasonNumber: 1,
          episodeNumber: 1,
        },
        "player-token",
      ),
    ).toBe(
      "https://data.vidsrc.sh/api.php?type=tv&tmdb=1396&season=1&episode=1&stream_urls&api_token=player-token",
    );
  });

  it("discovers the player from vidsrc.sh and reads the single-use api token", () => {
    expect(buildVidsrcDiscoveryUrl({ mediaType: "movie", tmdbId: 550 })).toBe(
      "https://vidsrc.sh/vs_src.php?type=movie&id=550",
    );
    expect(buildVidsrcShellReferer({ mediaType: "movie", tmdbId: 550 })).toBe(
      "https://vidsrc.sh/embed/movie/550",
    );
    expect(
      vidsrcPlayerUrlFromDiscoverySrc(
        "https://stellarconductornexus.com/embed/movie/550?vs=abc",
      ),
    ).toBe("https://stellarconductornexus.com/embed/player/movie/550?vs=abc");
    expect(
      vidsrcPlayerUrlFromDiscoverySrc("https://evil.example/movie/550"),
    ).toBeNull();
    expect(
      extractVidsrcApiToken(
        '<script>window.CONFIG = {"apiToken":"eyJleHAiOjE3OTM2OTc2OTQ.signature"};</script>',
      ),
    ).toBe("eyJleHAiOjE3OTM2OTc2OTQ.signature");
    expect(extractVidsrcApiToken("<html></html>")).toBeNull();
  });

  it("collects plaintext stream_urls arrays", () => {
    expect(
      collectVidsrcStreamUrlCandidates({
        data: {
          stream_urls: [
            "https://cdn.example/pl/abc/master.m3u8",
            "https://other.example/pl/def/master.m3u8",
          ],
        },
      }),
    ).toEqual({
      plaintext: [
        "https://cdn.example/pl/abc/master.m3u8",
        "https://other.example/pl/def/master.m3u8",
      ],
      encrypted: null,
      wasmUrl: null,
      wasmInline: null,
    });
  });

  it("splits newline-separated plaintext stream_urls", () => {
    expect(
      collectVidsrcStreamUrlCandidates({
        data: {
          stream_urls: "https://cdn.example/a.m3u8\nhttps://cdn.example/b.m3u8",
        },
      }),
    ).toEqual({
      plaintext: ["https://cdn.example/a.m3u8", "https://cdn.example/b.m3u8"],
      encrypted: null,
      wasmUrl: null,
      wasmInline: null,
    });
  });

  it("keeps encrypted stream_urls with wasm metadata", () => {
    expect(
      collectVidsrcStreamUrlCandidates({
        data: { stream_urls: "KzTHPy+/encrypted" },
        vs: { w: 1, wasm_url: "https://data.vidsrcme.ru/wasm.php?w=1" },
      }),
    ).toEqual({
      plaintext: [],
      encrypted: "KzTHPy+/encrypted",
      wasmUrl: "https://data.vidsrcme.ru/wasm.php?w=1",
      wasmInline: null,
    });
  });

  it("parses JWT token responses including JSON envelopes", () => {
    expect(parseVidsrcTokenResponse(" eyJabc.def ")).toBe("eyJabc.def");
    expect(parseVidsrcTokenResponse('{"token":"eyJfromjson"}')).toBe(
      "eyJfromjson",
    );
    expect(parseVidsrcTokenResponse("<html><h1>429</h1></html>")).toBe("");
  });

  it("appends or substitutes VidSrc stream tokens", () => {
    expect(
      applyVidsrcStreamToken(
        "https://cdn.example/pl/abc/master.m3u8",
        "eyJjwt",
      ),
    ).toBe("https://cdn.example/pl/abc/master.m3u8?token=eyJjwt");
    expect(
      applyVidsrcStreamToken(
        "https://cdn.example/list.m3u8?token=__TOKEN__",
        "eyJjwt",
      ),
    ).toBe("https://cdn.example/list.m3u8?token=eyJjwt");
  });

  it("parses vidsrc.wtf JSON wrapped in HTML", () => {
    const payload = parseVidsrcMirrorBody(
      '<pre>{"stream":{"url":"https://cdn.example/hls.m3u8"}}</pre>',
    );
    expect(payload?.stream?.url).toBe("https://cdn.example/hls.m3u8");
  });

  it("builds vidsrc mirror API urls", () => {
    expect(buildVidsrcMirrorApiUrl({ mediaType: "movie", tmdbId: 550 })).toBe(
      "https://api.vidsrc.wtf/source/movie/550",
    );
    expect(
      buildVidsrcMirrorApiUrl({
        mediaType: "tv",
        tmdbId: 1399,
        seasonNumber: 1,
        episodeNumber: 1,
      }),
    ).toBe("https://api.vidsrc.wtf/source/tv/1399/1/1");
  });
});
