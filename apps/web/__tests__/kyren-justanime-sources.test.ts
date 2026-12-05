import { describe, expect, it } from "vitest";

import {
  ANINEKO_MIRRORS,
  rankJustanimeSources,
} from "@/lib/scrape/anime/providers/justanime";
import {
  KYREN_SERVERS_DUB,
  KYREN_SERVERS_SUB,
  rankKyrenSources,
} from "@/lib/scrape/anime/providers/kyren";

describe("kyren server cycling", () => {
  it("keeps sub servers in viper → kayo → raze → jett order", () => {
    expect([...KYREN_SERVERS_SUB]).toEqual(["viper", "kayo", "raze", "jett"]);
  });

  it("ranks 1080p ahead of 720p so cycling still prefers quality", () => {
    const ranked = rankKyrenSources([
      {
        provider: "pahe",
        quality: "720p",
        url: "https://api.kyren.moe/v1/hls/m/lo",
      },
      {
        provider: "pahe",
        quality: "1080p",
        url: "https://api.kyren.moe/v1/hls/m/hi",
      },
    ]);
    expect(ranked.map((source) => source.quality)).toEqual(["1080p", "720p"]);
  });

  it("starts a dub on English when Hindi or Tamil is higher quality or listed first", () => {
    const ranked = rankKyrenSources(
      [
        {
          quality: "1080p",
          language: "Hindi",
          url: "https://cdn.example/hi",
        },
        {
          quality: "1080p",
          language: "Tamil",
          url: "https://cdn.example/ta",
        },
        {
          quality: "720p",
          language: "eng",
          url: "https://cdn.example/en",
        },
      ],
      "dub",
    );
    expect(ranked.map((source) => source.url)).toEqual([
      "https://cdn.example/en",
      "https://cdn.example/hi",
      "https://cdn.example/ta",
    ]);
  });

  it("keeps quality order when a dub list has no English source", () => {
    const ranked = rankKyrenSources(
      [
        {
          quality: "720p",
          language: "hi",
          url: "https://cdn.example/hi",
        },
        {
          quality: "1080p",
          language: "ta",
          url: "https://cdn.example/ta",
        },
      ],
      "dub",
    );
    expect(ranked.map((source) => source.language)).toEqual(["ta", "hi"]);
  });

  it("does not reorder unlabeled dub sources", () => {
    const ranked = rankKyrenSources(
      [
        { quality: "720p", url: "https://cdn.example/lo" },
        { quality: "1080p", url: "https://cdn.example/hi" },
      ],
      "dub",
    );
    expect(ranked.map((source) => source.quality)).toEqual(["1080p", "720p"]);
  });

  it("keeps an explicit sub on Japanese when English is also listed", () => {
    const ranked = rankKyrenSources(
      [
        {
          quality: "1080p",
          language: "English",
          url: "https://cdn.example/en",
        },
        {
          quality: "720p",
          language: "jpn",
          url: "https://cdn.example/ja",
        },
      ],
      "sub",
    );
    expect(ranked.map((source) => source.url)).toEqual([
      "https://cdn.example/ja",
      "https://cdn.example/en",
    ]);
  });

  it("includes raze before jett on both sub and dub lists", () => {
    expect(KYREN_SERVERS_SUB.indexOf("raze")).toBeLessThan(
      KYREN_SERVERS_SUB.indexOf("jett"),
    );
    expect(KYREN_SERVERS_DUB.indexOf("raze")).toBeLessThan(
      KYREN_SERVERS_DUB.indexOf("jett"),
    );
  });
});

describe("justanime source cycling", () => {
  it("tries anineko hd2 before hd3 before hd1", () => {
    expect([...ANINEKO_MIRRORS]).toEqual(["hd2", "hd3", "hd1"]);
  });

  it("skips non-hls sources and ranks auto below 1080p", () => {
    const ranked = rankJustanimeSources([
      { url: "https://cdn.example/360.m3u8", quality: "360p", isM3U8: true },
      { url: "https://cdn.example/clip.mp4", quality: "1080p", isM3U8: false },
      { url: "https://cdn.example/auto.m3u8", quality: "auto", isM3U8: true },
      { url: "https://cdn.example/1080.m3u8", quality: "1080p" },
    ]);
    expect(ranked.map((source) => source.quality)).toEqual([
      "1080p",
      "auto",
      "360p",
    ]);
  });
});
