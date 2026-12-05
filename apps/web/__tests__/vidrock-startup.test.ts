import { createCipheriv } from "node:crypto";
import { expect, it, vi } from "vitest";
import { scrapeFetchText } from "@/lib/scrape/fetch";
import { probeScrapePlaybackPath } from "@/lib/scrape/playback-probe";
import { fetchVdrkCatalogSubtitles } from "@/lib/scrape/subtitles";
import { scrapeVidrock } from "@/lib/scrape/providers/vidrock";
import {
  pickVidrockAudioVersions,
  scoreVidrockCandidate,
  vidrockCandidateIsGoodEnough,
  vidrockLanguageCode,
} from "@/lib/scrape/providers/vidrock-source-score";

vi.mock("@/lib/scrape/fetch", () => ({
  scrapeFetchText: vi.fn(),
  scrapeFetch: vi.fn(),
  cancelResponseBody: vi.fn(),
}));
vi.mock("@/lib/scrape/playback-probe", () => ({
  SCRAPE_PLAY_PROBE_RETRY_ATTEMPTS: 1,
  SCRAPE_PLAY_PROBE_TIMEOUT_MS: 5_000,
  probeScrapePlaybackPath: vi.fn(),
}));
vi.mock("@/lib/scrape/subtitles", () => ({
  fetchVdrkCatalogSubtitles: vi.fn(
    () =>
      new Promise(() => {
        /* Simulate a catalog that never responds. */
      }),
  ),
  buildVdrkCatalogSubtitleApiUrl: vi.fn(),
  parseVdrkCatalogSubtitleEntries: vi.fn(),
}));

it("returns validated video without waiting for the subtitle catalog", async () => {
  const streamUrl = "https://cdn.example/movie.m3u8";
  const key = Buffer.from(
    "7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f",
    "hex",
  );
  const iv = Buffer.alloc(12, 1);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    iv,
    cipher.update(streamUrl),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString("base64url");
  vi.mocked(scrapeFetchText).mockResolvedValue({
    status: 200,
    text: JSON.stringify({ Orion: { type: "hls", url: encrypted } }),
  });
  vi.mocked(probeScrapePlaybackPath).mockResolvedValue(true);
  await expect(
    scrapeVidrock({ mediaType: "movie", tmdbId: 119738 }),
  ).resolves.toMatchObject({
    ok: true,
    streamUrl,
    validated: true,
  });
  expect(fetchVdrkCatalogSubtitles).not.toHaveBeenCalled();
});

it("plays English when a taller Hindi file is also listed", async () => {
  const english = "https://cdn.example/english.m3u8";
  const hindi = "https://cdn.example/hindi/720/index.m3u8";
  const key = Buffer.from(
    "7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f",
    "hex",
  );
  const encrypt = (url: string) => {
    const iv = Buffer.alloc(12, 2);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    return Buffer.concat([
      iv,
      cipher.update(url),
      cipher.final(),
      cipher.getAuthTag(),
    ]).toString("base64url");
  };
  vi.mocked(scrapeFetchText).mockResolvedValue({
    status: 200,
    text: JSON.stringify({
      Lyra: { type: "hls", url: encrypt(hindi), language: "Hindi" },
      Nova: { type: "hls", url: encrypt(english), language: "English" },
    }),
  });
  const probed: string[] = [];
  vi.mocked(probeScrapePlaybackPath).mockImplementation(
    async (payload, _kind, options) => {
      probed.push(payload.url);
      if (options?.measured) options.measured.maxVideoHeight = 1080;
      return true;
    },
  );

  await expect(
    scrapeVidrock({
      mediaType: "movie",
      tmdbId: 138843,
      preferredAudioLang: "hi",
    }),
  ).resolves.toMatchObject({
    ok: true,
    streamUrl: english,
    defaultAudioLang: "en",
    audioVersions: [
      { lang: "en", label: "English", url: english },
      { lang: "hi", label: "Hindi", url: hindi },
    ],
  });
  expect(probed).toEqual([english]);
});

it("keeps English in the audio menu when only Hindi probes", async () => {
  const english = "https://cdn.example/english.m3u8";
  const hindi = "https://cdn.example/hindi/480/index.m3u8";
  const key = Buffer.from(
    "7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f",
    "hex",
  );
  const encrypt = (url: string) => {
    const iv = Buffer.alloc(12, 3);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    return Buffer.concat([
      iv,
      cipher.update(url),
      cipher.final(),
      cipher.getAuthTag(),
    ]).toString("base64url");
  };
  vi.mocked(scrapeFetchText).mockResolvedValue({
    status: 200,
    text: JSON.stringify({
      Nova: { type: "hls", url: encrypt(english), language: "English" },
      Elara: { type: "hls", url: encrypt(hindi), language: "Hindi" },
    }),
  });
  vi.mocked(probeScrapePlaybackPath).mockImplementation(async (payload) =>
    payload.url === hindi ? true : false,
  );

  await expect(
    scrapeVidrock({ mediaType: "movie", tmdbId: 138843 }),
  ).resolves.toMatchObject({
    ok: true,
    streamUrl: hindi,
    defaultAudioLang: "en",
    audioVersions: [
      { lang: "en", label: "English", url: english },
      { lang: "hi", label: "Hindi", url: hindi },
    ],
  });
});

it("picks the taller file for each spoken language", () => {
  expect(vidrockLanguageCode("English")).toBe("en");
  expect(vidrockLanguageCode("Hindi")).toBe("hi");
  expect(
    pickVidrockAudioVersions(
      [
        {
          name: "Elara",
          type: "hls",
          language: "Hindi",
          url: "https://cdn.example/480/index.m3u8",
        },
        {
          name: "Lyra",
          type: "hls",
          language: "Hindi",
          url: "https://cdn.example/720/index.m3u8",
        },
        {
          name: "Nova",
          type: "hls",
          language: "English",
          url: "https://cdn.example/english.m3u8",
        },
      ],
      {
        language: "English",
        streamUrl: "https://cdn.example/english-probed.m3u8",
      },
    ),
  ).toEqual([
    {
      lang: "en",
      label: "English",
      url: "https://cdn.example/english-probed.m3u8",
    },
    { lang: "hi", label: "Hindi", url: "https://cdn.example/720/index.m3u8" },
  ]);
});

it("ranks a measured 1080p source above a faster low-resolution name", () => {
  expect(vidrockCandidateIsGoodEnough(1080)).toBe(true);
  expect(vidrockCandidateIsGoodEnough(1072)).toBe(true);
  expect(vidrockCandidateIsGoodEnough(720)).toBe(false);
  expect(vidrockCandidateIsGoodEnough(0)).toBe(false);
  expect(scoreVidrockCandidate({ height: 1080, priority: 30 })).toBeGreaterThan(
    scoreVidrockCandidate({ height: 720, priority: 100 }),
  );
  expect(scoreVidrockCandidate({ height: 720, priority: 100 })).toBeGreaterThan(
    scoreVidrockCandidate({ height: 0, priority: 100 }),
  );
});

it("hides the audio menu when VidRock language labels share one hls_mps timeline", () => {
  const english =
    "https://img1.fcxmb.com/hls_mps/71833afd78ade2434da06215bc65a31de5a022d4/720/index_266.m3u8?Expires=1";
  expect(
    pickVidrockAudioVersions(
      [
        {
          name: "Lyra",
          type: "hls",
          language: "English",
          url: english,
        },
        {
          name: "Vega",
          type: "hls",
          language: "Hindi",
          url: "https://img1.hscow.com/hls_mps/71833afd78ade2434da06215bc65a31de5a022d4/720/index_287.m3u8?Expires=2",
        },
        {
          name: "Aether",
          type: "hls",
          language: "Telugu",
          url: "https://img1.fcxmb.com/hls_mps/71833afd78ade2434da06215bc65a31de5a022d4/480/index_266.m3u8?Expires=3",
        },
      ],
      {
        language: "English",
        streamUrl: english,
      },
    ),
  ).toEqual([]);
});
