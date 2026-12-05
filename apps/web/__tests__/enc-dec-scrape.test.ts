import { describe, expect, it } from "vitest";

import {
  extractEncDecPlayableStreams,
  mapEncDecQualities,
  mapEncDecSubtitles,
  rankEncDecStreams,
} from "@/lib/scrape/enc-dec/stream-extract";
import {
  decryptMegaplayEnc,
  megaplaySourceFromPayload,
} from "@/lib/scrape/megaplay-sources";
import { buildVidlinkApiUrl } from "@/lib/scrape/providers/vidlink";
import { encryptVidlinkMediaId } from "@/lib/scrape/vidlink-cipher";
import { buildHexaApiUrl } from "@/lib/scrape/providers/hexa";
import { megaupMediaUrlFromEmbed } from "@/lib/scrape/megaup-cipher-core";
import { pickKaiSourcePath } from "@/lib/scrape/anime/animekai-helpers";

describe("stream extract", () => {
  it("collects nested HLS sources and prefers higher quality", () => {
    const streams = extractEncDecPlayableStreams(
      {
        sources: [
          { quality: "720p", url: "https://cdn.example/720/master.m3u8" },
          { quality: "1080p", url: "https://cdn.example/1080/master.m3u8" },
        ],
      },
      "https://vidlink.pro/",
    );

    expect(streams.map((stream) => stream.url)).toEqual([
      "https://cdn.example/1080/master.m3u8",
      "https://cdn.example/720/master.m3u8",
    ]);
  });

  it("maps alternate qualities excluding the primary stream", () => {
    const streams = rankEncDecStreams([
      { url: "https://cdn.example/a.m3u8", label: "1080p" },
      { url: "https://cdn.example/b.m3u8", label: "720p" },
    ]);

    expect(
      mapEncDecQualities(streams, "https://cdn.example/a.m3u8", "https://ref/"),
    ).toEqual([
      {
        label: "720p",
        url: "https://cdn.example/b.m3u8",
        referer: "https://ref/",
      },
    ]);
  });

  it("extracts the VidLink stream.qualities shape with per-stream referer", () => {
    const streams = extractEncDecPlayableStreams(
      {
        sourceId: "mbVault",
        stream: {
          type: "file",
          qualities: {
            "360": {
              type: "mp4",
              url: "https://cdn.example/360.mp4",
              headers: { referer: "https://filmboom.top/" },
            },
            "720": {
              type: "mp4",
              url: "https://cdn.example/720.mp4",
              headers: { referer: "https://filmboom.top/" },
            },
          },
          captions: [
            {
              url: "https://cdn.example/en.srt",
              language: "English",
              type: "srt",
            },
          ],
        },
      },
      "https://vidlink.pro/",
    );

    expect(streams.map((stream) => stream.url)).toEqual([
      "https://cdn.example/720.mp4",
      "https://cdn.example/360.mp4",
    ]);
    expect(streams[0]?.referer).toBe("https://filmboom.top/");

    expect(
      mapEncDecSubtitles(
        {
          stream: {
            captions: [
              {
                url: "https://cdn.example/en.srt",
                language: "English",
                type: "srt",
              },
            ],
          },
        },
        "https://vidlink.pro/",
      ),
    ).toEqual([
      {
        lang: "English",
        url: "https://cdn.example/en.srt",
        referer: "https://vidlink.pro/",
        format: "srt",
      },
    ]);
  });

  it("plays the h264 rendition ahead of a higher HEVC file", () => {
    const streams = extractEncDecPlayableStreams(
      {
        stream: {
          type: "file",
          qualities: {
            "360": {
              type: "mp4",
              codecName: "h264",
              url: "https://bcdn.hakunaymatata.com/resource/h264-file.mp4",
            },
            "720": {
              type: "mp4",
              codecName: "hevc",
              url: "https://bcdn.hakunaymatata.com/resource/h265/hevc-file.mp4",
            },
          },
        },
      },
      "https://vidlink.pro/",
    );

    expect(streams.map((stream) => stream.url)).toEqual([
      "https://bcdn.hakunaymatata.com/resource/h264-file.mp4",
      "https://bcdn.hakunaymatata.com/resource/h265/hevc-file.mp4",
    ]);
  });
});

describe("vidlink helpers", () => {
  it("builds movie and tv api urls from encrypted ids", () => {
    expect(
      buildVidlinkApiUrl({ mediaType: "movie", tmdbId: 550 }, "enc-id"),
    ).toBe("https://vidlink.pro/api/b/movie/enc-id");
    expect(
      buildVidlinkApiUrl(
        {
          mediaType: "tv",
          tmdbId: 1399,
          seasonNumber: 1,
          episodeNumber: 2,
        },
        "enc-id",
      ),
    ).toBe("https://vidlink.pro/api/b/tv/enc-id/1/2");
  });

  it("builds native VidLink route tokens without enc-dec", () => {
    const token = encryptVidlinkMediaId(550);
    expect(token.length).toBeGreaterThan(40);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(token.startsWith("AAAAAAAAAAAAAAAAAAAAAAAA")).toBe(true);
  });
});

describe("hexa helpers", () => {
  it("builds tmdb movie and episode api urls", () => {
    expect(buildHexaApiUrl({ mediaType: "movie", tmdbId: 550 })).toBe(
      "https://theemoviedb.hexa.su/api/tmdb/movie/550/images",
    );
    expect(
      buildHexaApiUrl({
        mediaType: "tv",
        tmdbId: 1399,
        seasonNumber: 1,
        episodeNumber: 1,
      }),
    ).toBe(
      "https://theemoviedb.hexa.su/api/tmdb/tv/1399/season/1/episode/1/images",
    );
  });
});

describe("megaup helpers", () => {
  it("rewrites embed urls to media endpoints", () => {
    expect(megaupMediaUrlFromEmbed("https://megaup.site/e/abc123/stream")).toBe(
      "https://megaup.site/media/abc123/stream",
    );
  });
});

describe("megaplay helpers", () => {
  it("decrypts the AES-CBC enc blob returned by getSources", () => {
    const enc =
      "wdeBruh3qqn_i5wUNnyaPcXqidp1UWP84FfPHzGyKXCgHGasOX00z6EKygA_DhPQD8gCfv3ziSOYqDPcbu1Z060vJa5g_djMKG8gEkuv9BG9NrVBa7U7UZznIjge8HfiKJTZUwIVIEKFJX4N-3NMEbUDttANhDWnLJoDnBelLqw";
    expect(decryptMegaplayEnc(enc)).toEqual({
      file: "https://fetch.nexabloom.top/anime/c399862d3b9d6b76c8436e924a68c45b/8b41beec050034c872dfcb26c552b36c/master.m3u8",
    });
  });

  it("resolves a plain sources.file payload", () => {
    expect(
      megaplaySourceFromPayload({
        sources: { file: "https://cdn.example/max.m3u8" },
      }),
    ).toBe("https://cdn.example/max.m3u8");
  });
});

describe("animekai db helpers", () => {
  it("picks softsub paths from enc-dec kai db entries", () => {
    const path = pickKaiSourcePath(
      {
        episodes: {
          "1": {
            "3": {
              sources: {
                softsub: { server1: "/media/abc" },
                dub: { server1: "/media/dub" },
              },
            },
          },
        },
      },
      { anilistId: 1, episodeNumber: 3, translationType: "sub" },
    );

    expect(path).toBe("/media/abc");
  });
});
