import { describe, expect, it, vi } from "vitest";

// The captured v2 envelope below needs the real VidNest secret, which lives
// only in deploy env. Self-sealed envelopes work with any secret.
const realVidnestSecretsConfigured = Boolean(
  process.env.VIDNEST_STREAM_CIPHER_SECRETS,
);
process.env.VIDNEST_STREAM_CIPHER_SECRETS ||= "test-vidnest-stream-secret";
import * as scrapeHttp from "@/lib/scrape/fetch";
import * as playbackProbe from "@/lib/scrape/playback-probe";
import * as vidnestEnvelope from "@/lib/scrape/vidnest-stream-nonce";

import {
  buildVidnestMediaPath,
  extractVidnestStreams,
  isFreshVidnestSignedUrl,
  isVidnestClientOnlyCdn,
  mapVidnestCaptions,
  pickVidnestStreamUrl,
  rankVidnestStreamUrls,
  refererForVidnestStream,
} from "@/lib/scrape/vidnest-shared";
import { decodeVidnestPayload } from "@/lib/scrape/vidnest-crypto";
import { resetVidnestCipherNotifyForTests } from "@/lib/scrape/vidnest-rotation-notify";
import {
  appendVidnestStreamNonce,
  decryptVidnestV2Payload,
  parseVidnestApiBody,
  VIDNEST_NEW_API_ORIGIN,
  getVidnestStreamCipherSecrets,
} from "@/lib/scrape/vidnest-stream-nonce";
import {
  isUndersizedVidnestMp4,
  readVidnestContentLength,
  scrapeVidNest,
  VIDNEST_EXTRA_QUALITIES,
  VIDNEST_MIN_MP4_BYTES,
  VIDNEST_PLAYABLE_CANDIDATE_BATCH,
  VIDNEST_PLAYABLE_CANDIDATE_LIMIT,
} from "@/lib/scrape/providers/vidnest";

describe("vidnest scrape helpers", () => {
  it("probes an MP4 after a rejected size request and prefers it to browser-only sources", async () => {
    const url = "https://media.example/video.mp4";
    const fetchText = vi
      .spyOn(scrapeHttp, "scrapeFetchText")
      .mockResolvedValue({
        status: 200,
        text: "{}",
      });
    const parse = vi
      .spyOn(vidnestEnvelope, "parseVidnestApiBody")
      .mockResolvedValue({
        streams: [
          { url: "https://bcdn.hakunaymatata.com/video.mp4?sign=abcdef1234" },
          { url },
        ],
      });
    const fetchMedia = vi.spyOn(scrapeHttp, "scrapeFetch").mockImplementation(
      async () =>
        new Response(null, {
          status: 416,
          headers: { "content-length": "20" },
        }),
    );
    const probe = vi
      .spyOn(playbackProbe, "probeScrapePlaybackPath")
      .mockResolvedValue(true);
    try {
      expect(
        await scrapeVidNest({ mediaType: "movie", tmdbId: 550 }),
      ).toMatchObject({
        ok: true,
        streamUrl: url,
        validated: true,
      });
      expect(probe.mock.calls[0]?.[0].url).toBe(url);
      probe.mockResolvedValueOnce(false);
      const fallback = await scrapeVidNest({ mediaType: "movie", tmdbId: 550 });
      expect(fallback).toMatchObject({
        ok: true,
        streamUrl: "https://bcdn.hakunaymatata.com/video.mp4?sign=abcdef1234",
      });
      expect(fallback).not.toHaveProperty("validated");
    } finally {
      fetchText.mockRestore();
      parse.mockRestore();
      fetchMedia.mockRestore();
      probe.mockRestore();
    }
  });
  it("caps playable probes at four candidates racing two at a time", () => {
    expect(VIDNEST_PLAYABLE_CANDIDATE_LIMIT).toBe(4);
    expect(VIDNEST_PLAYABLE_CANDIDATE_BATCH).toBe(2);
    expect(VIDNEST_EXTRA_QUALITIES).toBe(3);
    expect(VIDNEST_MIN_MP4_BYTES).toBe(8 * 1024 * 1024);
  });

  it("rejects sub-feature MP4 stubs from content-range totals", () => {
    const stub = readVidnestContentLength(
      new Headers({ "content-range": "bytes 0-1/952810" }),
    );
    expect(stub).toBe(952810);
    expect(isUndersizedVidnestMp4(stub)).toBe(true);
    expect(isUndersizedVidnestMp4(20_000_000)).toBe(false);
    expect(isUndersizedVidnestMp4(null)).toBe(false);
  });
  it("builds movie and tv media paths", () => {
    expect(buildVidnestMediaPath({ mediaType: "movie", tmdbId: 550 })).toBe(
      "movie/550",
    );
    expect(
      buildVidnestMediaPath({
        mediaType: "tv",
        tmdbId: 1399,
        seasonNumber: 1,
        episodeNumber: 1,
      }),
    ).toBe("tv/1399/1/1");
    expect(buildVidnestMediaPath({ mediaType: "tv", tmdbId: 1399 })).toBeNull();
  });

  it("prefers HLS streams and English when available", () => {
    const url = pickVidnestStreamUrl([
      {
        type: "mp4",
        language: "MAIN",
        url: "https://cdn.example/video.mp4",
      },
      {
        type: "hls",
        language: "Hindi",
        url: "https://cdn.example/hindi.m3u8",
      },
      {
        type: "hls",
        language: "English",
        url: "https://cdn.example/english.m3u8",
      },
    ]);

    expect(url).toBe("https://cdn.example/english.m3u8");
    expect(
      rankVidnestStreamUrls([
        {
          type: "hls",
          language: "Hindi",
          url: "https://cdn.example/hindi.m3u8",
        },
        { type: "hls", url: "https://cdn.example/unlabeled.m3u8" },
        {
          type: "mp4",
          language: "eng",
          url: "https://cdn.example/english.mp4",
        },
      ]),
    ).toEqual([
      "https://cdn.example/english.mp4",
      "https://cdn.example/hindi.m3u8",
      "https://cdn.example/unlabeled.m3u8",
    ]);
  });

  it("plays labeled English before a faster Hindi or unlabeled stream", async () => {
    const english = "https://cdn.example/english.mp4";
    const hindi = "https://cdn.example/hindi.m3u8";
    const unlabeled = "https://cdn.example/first.m3u8";
    const fetchText = vi
      .spyOn(scrapeHttp, "scrapeFetchText")
      .mockResolvedValue({
        status: 200,
        text: "{}",
      });
    const parse = vi
      .spyOn(vidnestEnvelope, "parseVidnestApiBody")
      .mockResolvedValue({
        streams: [
          { url: unlabeled, type: "hls" },
          { url: hindi, type: "hls", language: "Hindi" },
          { url: english, type: "mp4", language: "English" },
        ],
      });
    const fetchMedia = vi.spyOn(scrapeHttp, "scrapeFetch").mockResolvedValue(
      new Response(null, {
        status: 200,
        headers: { "content-length": String(20_000_000) },
      }),
    );
    const probed: string[] = [];
    const probe = vi
      .spyOn(playbackProbe, "probeScrapePlaybackPath")
      .mockImplementation(async (payload) => {
        probed.push(payload.url);
        if (payload.url === english) {
          await new Promise((resolve) => setTimeout(resolve, 30));
        }
        return true;
      });
    try {
      await expect(
        scrapeVidNest({ mediaType: "movie", tmdbId: 550 }),
      ).resolves.toMatchObject({
        ok: true,
        streamUrl: english,
        validated: true,
        defaultAudioLang: "en",
        audioVersions: [
          { lang: "en", label: "English", url: english },
          { lang: "hi", label: "Hindi", url: hindi },
        ],
      });
      expect(probed).toEqual([english]);
    } finally {
      fetchText.mockRestore();
      parse.mockRestore();
      fetchMedia.mockRestore();
      probe.mockRestore();
    }
  });

  it("starts on a signed English CDN and keeps Hindi in the menu", async () => {
    const english =
      "https://bcdn.hakunaymatata.com/english.mp4?sign=abcdef1234";
    const hindi = "https://cdn.example/hindi.m3u8";
    const fetchText = vi
      .spyOn(scrapeHttp, "scrapeFetchText")
      .mockResolvedValue({
        status: 200,
        text: "{}",
      });
    const parse = vi
      .spyOn(vidnestEnvelope, "parseVidnestApiBody")
      .mockResolvedValue({
        streams: [
          { url: hindi, type: "hls", language: "Hindi" },
          { url: english, type: "mp4", language: "en" },
        ],
      });
    const probe = vi
      .spyOn(playbackProbe, "probeScrapePlaybackPath")
      .mockResolvedValue(true);
    try {
      await expect(
        scrapeVidNest({ mediaType: "movie", tmdbId: 550 }),
      ).resolves.toMatchObject({
        ok: true,
        streamUrl: english,
        defaultAudioLang: "en",
        audioVersions: [
          { lang: "en", label: "English", url: english },
          { lang: "hi", label: "Hindi", url: hindi },
        ],
      });
      expect(probe).not.toHaveBeenCalled();
    } finally {
      fetchText.mockRestore();
      parse.mockRestore();
      probe.mockRestore();
    }
  });

  it("keeps secondary resolver streams available for validation fallback", () => {
    expect(
      rankVidnestStreamUrls([
        { type: "hls", url: "https://blocked.example/master.m3u8" },
        { type: "cloudflare", url: "https://working.example/cf-master.txt" },
      ]),
    ).toEqual([
      "https://blocked.example/master.m3u8",
      "https://working.example/cf-master.txt",
    ]);
    expect(
      refererForVidnestStream("https://working.example/cf-master.txt"),
    ).toBe("https://working.example/");
    expect(
      refererForVidnestStream("https://bcdn.hakunaymatata.com/videos/foo.mp4"),
    ).toBe("");
    expect(
      isVidnestClientOnlyCdn("https://bcdnxw.hakunaymatata.com/foo.mp4"),
    ).toBe(true);
  });

  it("skips non-string stream urls without throwing", () => {
    expect(() =>
      extractVidnestStreams({
        streams: [
          { url: { nested: true } as unknown as string },
          { link: ["https://cdn.example/a.m3u8"] as unknown as string },
          { url: "https://cdn.example/ok.m3u8" },
        ],
      }),
    ).not.toThrow();
    expect(
      extractVidnestStreams({
        streams: [
          { url: { nested: true } as unknown as string },
          { url: "https://cdn.example/ok.m3u8" },
        ],
      }),
    ).toEqual([{ url: "https://cdn.example/ok.m3u8" }]);
  });

  it("normalizes movies5f downloads and moviebox url payloads", () => {
    expect(
      extractVidnestStreams({
        code: 0,
        data: {
          downloads: [
            { url: "https://bcdn.hakunaymatata.com/a.mp4", resolution: 720 },
            { url: "https://bcdn.hakunaymatata.com/b.mp4", resolution: 1080 },
          ],
        },
      }),
    ).toEqual([
      {
        url: "https://bcdn.hakunaymatata.com/a.mp4",
        type: "mp4",
        language: "720p",
      },
      {
        url: "https://bcdn.hakunaymatata.com/b.mp4",
        type: "mp4",
        language: "1080p",
      },
    ]);

    expect(
      extractVidnestStreams({
        provider: "MovieBox",
        url: [
          {
            lang: "en",
            link: "https://cdn.example/movie.mp4",
            resolution: "1080",
            type: "mp4",
          },
        ],
      }),
    ).toEqual([
      {
        url: "https://cdn.example/movie.mp4",
        type: "mp4",
        language: "en",
      },
    ]);

    expect(
      extractVidnestStreams({
        streams: [
          {
            headers: { Referer: "https://gemma416okl.com" },
            language: "English",
            type: "hls",
            url: "https://cdn.example/master.m3u8",
          },
        ],
      }),
    ).toEqual([
      {
        url: "https://cdn.example/master.m3u8",
        type: "hls",
        language: "English",
        referer: "https://gemma416okl.com",
      },
    ]);
  });

  it("maps captions to subtitle tracks", () => {
    expect(
      mapVidnestCaptions([
        { lan: "en", lanName: "English", url: "https://cdn.example/en.srt" },
        { lan: "en", lanName: "English", url: "https://cdn.example/en.srt" },
      ]),
    ).toEqual([{ lang: "English", url: "https://cdn.example/en.srt" }]);
  });

  it("checks signed hakunaymatata URLs", () => {
    const signed =
      "https://bcdn.hakunaymatata.com/a.mp4?sign=0504f0cf8ae04f5935eb96c4c2b7db53&t=1783806546";

    expect(isFreshVidnestSignedUrl(signed)).toBe(true);
    expect(
      isFreshVidnestSignedUrl(
        "https://bcdn.hakunaymatata.com/a.mp4?t=1783806546",
      ),
    ).toBe(false);
    expect(isFreshVidnestSignedUrl("https://cdn.example/master.m3u8")).toBe(
      false,
    );
  });

  it("appends stream nonce query params for promox.vidnest.fun", () => {
    const base = `${VIDNEST_NEW_API_ORIGIN}/movies5f/movie/550`;
    const withNonce = appendVidnestStreamNonce(base);
    expect(withNonce).toMatch(
      /^https:\/\/promox\.vidnest\.fun\/movies5f\/movie\/550\?_n=[A-Za-z0-9_-]+$/,
    );
    expect(appendVidnestStreamNonce(`${base}?foo=bar`)).toMatch(
      /foo=bar&_n=[A-Za-z0-9_-]+$/,
    );
    expect(appendVidnestStreamNonce("https://cdn.example/stream.m3u8")).toBe(
      "https://cdn.example/stream.m3u8",
    );
  });

  it.skipIf(!realVidnestSecretsConfigured)(
    "decrypts VidNest API v2 envelopes",
    async () => {
      const envelope = {
        v: 2,
        n: "aLh0SSM2wD9BL29fJNmNXQ",
        d: "QIdKa3XlTcu5lB2CGyQ1zJPu_RwIUzxd4gVWRR-HAZlfVGhI7zd2s_N-mslspGmZq0HDxAEVoIzsa9up2DFVi0DaYNfDPMxkw3TcFZqATIorXsCyyaG8ntHq28IuaRa_-69dt5ZILAtQwgv_oQsITpK7SVnfLbu8dt5Rm9zvfgl5qnqaXlokeAmKly6N4_OFIrcZxQ7UB8u8yjwT0G8JASdcXgrj06oLo5KUiGi9vCGiSvjqjPgU9sO1uqLj0NQUjwcN5FPSUuXeJr4s6SlDDW3Y5YwJfD_Clg7Sj6qE_92DY5WpMYqghE2rg1mjH1-NFYgzdTrCuCvpQg1I1fVWtMzmjUeScE_0leb0h6Ph9FnGsvoin36IpaTznNgaEO41_qNY9nIQ7ROzCaFC5Egd_J75_U93hjC2CwQWX0Gh2B9YzU74J0KCofsVGGnTL8y2M9sHypw43uD2cvwkXMIgM92koAfVnJX6WNXsSTswCOqHcETiRh74Qdesjd2kpxtbWIoAuKErTbc1hjCtSbvYPQM9S2ONKE9slZYFRMIw3b_uumIZrHHMs10dr09eH_lqpS72XXB8-FP103_tSVzyDh_c3CS7arkJ_LyV_52_Uurs9ZTAKbU81UL1Bfnf_enFBrzyO8H2aYFsf2SP0DXC4MKWHbMvu57bp2dDLEhrdDG3IN-wmR_OkOwLRNHYmLOYFT3Hl3RoPHGB_A20Zp4eAzlMyIIxgdKLxu5HCIHa86uVVQSMts4dDUGWdLKTKlilHlcdIUZQWgJFxqJh4vLg9nJqw_Lzsb41qcn9S9SnZMv79ik1eQe7EHuvyc9xOTl6aIDgcehbYWzMbDSKksipjj6shfbvIkc5l3iGKgpagP2icbUGG2H7Q8UTbsLPGDm0eUyigi8FS5X369EjSzFuZz-4626dcXRR-R1UvOa1hPs7LqugyKgUZ_cZxLtZqz_NTdHxMBfnDsRONRUFwW5t2AF6G_gfJB2cpYTdDeBRpJFf8i-6NYuQ93sB0I6yNldK_wxbiRGoTIxvQCplTqgBW2h1ILCvZDqQ-_pIFK4YgG3r40x2dSbRdMmg49Ilqo37nn_Vl-NlG97WsaJ3vgRQDlWvnM66TkiXF75npzRnf8xq2qpSv9uFX62jL0lN6bnqqLA3HHhD5PBAoEXla7p5S-xlco9Vh0e4AknrA_bzAxhYB9A5jE_Gwf4aTXMGcDE0wS18aTUg5vhgeJjNm_1M8L-QGpJoaYIdqNSkKmYVHRzYBKMYlYgroI22ALWWQ0dK0OGkV06RzM1msg7xoCWTWDgTTB89m2OXHwhlJFNarlPox63lIV31wynEXuANgjAsLctggMqiFQAMcNdrdaqtpThkgBcxpKqa2Alar1P_hy96yvywhtlR8v7rbXjlHk194dYEBN7gultDUFmQ8j_ZGRhzwEqw3y8N2MvpEbJDjIJ0BoRxo1sGr0Amu7HNatyXeDziNWTufdxJPNs-ZA1Bj-g0KF8McIDpmv_OhAcvqnCFRSuksNR_y4eSMjk4Wm9uJxA4nCem1T9g4b5IFu1EwJVbD4Ld85zU4vYGXfLjIXToy1ByLseoVFcQG_oAp2K9ANYvKEak6q9jGO3kt1iDDbFJQaDQTbky2If_fiQzl_c-uKfSx08G2-1n4qX8YKaxxQJHzRbU-cXTFY6TzyTGRJguT0TjnO_kvR7vdmmTm9k6CDPj3Kiug34LSbC04qcXujMtzOSzBDMDE9xsxO-D0wNkL68n5qYntLYMR_VOuy4RHSVdiAJkXBhRbpUBa_6OusihsKyFYx73H9NAsHCbC7CPVnxu1woZOeAl8b4nU8uW_LM9e5Al3FV8imwBIVeWkO8REHuySxmY4pELKCJAyyCgTNrVSeK0q9a3QwEG9zjwxivgr9ZCc1K7xGbHWtxEtmVCThdpw_tcZULDFa4ZT5DSE57t5nH4xgDJMcV3SI0tLySo30WlbKZe2xeV-K97gqU130mfTiEFkIRZNyLfKcjssHexTRB2yuf1C6hz5gXY6KajoMai_QYF5mzAHZauoTpk-pLLAyvYVzgyk-9GysUeBd6HKMRHeobXqtyXGiCSQCAkkkYscqzEfa2jEbiZY_EfKNTBOvz9XTPFNIF8pmxhl_ysDPDLIBCFrdD9jyH4RSfUnRI8RRELzTk3ZK5M34LafDPkilOslV-RueYJK9nVRyBIROAp6PPV18br88XpMnY3GDFsMXeP0kLhm1ukzYdI6LYRwkFqinctdLh9bIb_pQsLTN7UX3-Uaw",
      };

      const payload = await parseVidnestApiBody(JSON.stringify(envelope));
      const streams = payload ? extractVidnestStreams(payload) : [];
      expect(streams.length).toBeGreaterThan(0);
      expect(streams[0]?.url).toMatch(/^https:\/\//);
    },
  );

  it("decrypts envelopes sealed with the current VidNest secret", async () => {
    const nonce = "currentSecretNonce1";
    const secret = getVidnestStreamCipherSecrets()[0] ?? "";
    const plain = JSON.stringify({
      streams: [
        {
          url: "https://cdn.example/current.m3u8",
          type: "hls",
          language: "English",
        },
      ],
    });
    const keyBytes = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`${nonce}|${secret}`),
    );
    const key = await crypto.subtle.importKey(
      "raw",
      keyBytes,
      "AES-GCM",
      false,
      ["encrypt"],
    );
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        key,
        new TextEncoder().encode(plain),
      ),
    );
    const packed = new Uint8Array(iv.length + encrypted.length);
    packed.set(iv, 0);
    packed.set(encrypted, iv.length);
    const d = Buffer.from(packed)
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/u, "");

    const payload = await parseVidnestApiBody(
      JSON.stringify({ v: 2, n: nonce, d }),
    );
    expect(payload ? extractVidnestStreams(payload)[0]?.url : null).toBe(
      "https://cdn.example/current.m3u8",
    );
  });

  it("pages ntfy once when every VidNest secret fails to decrypt", async () => {
    const fetchMock = vi.fn(async () => new Response("ok", { status: 200 }));
    const previousTopic = process.env.VIDNEST_NTFY_TOPIC;
    vi.stubGlobal("fetch", fetchMock);
    process.env.VIDNEST_NTFY_TOPIC = "vidnest-k7m2q9p4x8";
    resetVidnestCipherNotifyForTests();

    try {
      await expect(parseVidnestApiBody("not-json")).resolves.toBeNull();
      await expect(
        parseVidnestApiBody(JSON.stringify({ data: "%%%" })),
      ).resolves.toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();

      const junk = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
      await expect(
        decryptVidnestV2Payload(junk, "rotated-nonce"),
      ).rejects.toThrow();
      await expect(
        decryptVidnestV2Payload(junk, "rotated-nonce"),
      ).rejects.toThrow();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith(
        "https://ntfy.sh/vidnest-k7m2q9p4x8",
        expect.objectContaining({
          method: "POST",
          headers: {
            Title: "VidNest rotated",
            Priority: "high",
          },
          body: "Stream decrypt failed. Update VIDNEST_STREAM_CIPHER_SECRETS.",
        }),
      );

      const nonce = "notifySuccessNonce1";
      const secret = getVidnestStreamCipherSecrets()[0] ?? "";
      const plain = JSON.stringify({
        streams: [{ url: "https://cdn.example/still-good.m3u8" }],
      });
      const keyBytes = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(`${nonce}|${secret}`),
      );
      const key = await crypto.subtle.importKey(
        "raw",
        keyBytes,
        "AES-GCM",
        false,
        ["encrypt"],
      );
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encrypted = new Uint8Array(
        await crypto.subtle.encrypt(
          { name: "AES-GCM", iv },
          key,
          new TextEncoder().encode(plain),
        ),
      );
      const packed = new Uint8Array(iv.length + encrypted.length);
      packed.set(iv, 0);
      packed.set(encrypted, iv.length);
      const d = Buffer.from(packed)
        .toString("base64")
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/u, "");

      await expect(decryptVidnestV2Payload(d, nonce)).resolves.toMatchObject({
        streams: [{ url: "https://cdn.example/still-good.m3u8" }],
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      resetVidnestCipherNotifyForTests();
      if (previousTopic === undefined) {
        delete process.env.VIDNEST_NTFY_TOPIC;
      } else {
        process.env.VIDNEST_NTFY_TOPIC = previousTopic;
      }
      vi.unstubAllGlobals();
    }
  });

  it("reads a single play URL from beta resolver payloads", () => {
    expect(
      extractVidnestStreams({
        status: "success",
        type: "hls",
        quality: "auto",
        url: "https://cdn.example/flix.m3u8",
      }),
    ).toEqual([
      {
        url: "https://cdn.example/flix.m3u8",
        type: "hls",
        language: "auto",
      },
    ]);
  });

  it("decodes VidNest custom-base64 payloads", async () => {
    const encoded =
      "lOybxZyG35gbEsXFlOywx5HUKui4EsmT6p2TL0ybFPJO3QAT7TycD8NXF6RrEHIXIuibx5E1Ebp1VpIgF8jXETjTxZGjI6EhEaNUDOEUEqJOF0EhEaNCxZBb7TezxaGjLaWjDPiOI5HrkMAt3QWrLbEjksEjkbECLbp4vsIS7M3bkMyTvbnzK54nIu1tFMvg70yWuuCV";
    const decoded = decodeVidnestPayload(encoded);

    expect(decoded.startsWith("{")).toBe(true);
    expect(decoded).toContain('"streams"');

    const legacyPayload = await parseVidnestApiBody(
      JSON.stringify({ data: encoded }),
    );
    expect(legacyPayload).not.toBeNull();
    expect(extractVidnestStreams(legacyPayload!)).toEqual(
      extractVidnestStreams(JSON.parse(decoded)),
    );
  });
});
