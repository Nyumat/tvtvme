import { describe, expect, it } from "vitest";

import { buildAnikinoAnimeUrl } from "@/lib/providers/embed-urls";
import {
  buildVidsyncStreamsUrl,
  pickVidsyncEnglishSource,
  scrapeVidsync,
} from "@/lib/scrape/providers/vidsync";

const english720 = {
  url: "https://img.hscow.com/hls/title/720/index.m3u8",
  quality: "720p",
  label: "Castle [English · 720p]",
  audioLanguage: "en",
  streamHeaders: { Referer: "https://api.hlowb.com/" },
};

describe("vidsync", () => {
  it("asks a shard for the English audio of a movie or episode", () => {
    expect(
      buildVidsyncStreamsUrl("https://shard.example", {
        mediaType: "movie",
        tmdbId: 129,
      }),
    ).toBe(
      "https://shard.example/api/core/streams?type=movie&id=129&season=1&episode=1&audio=english",
    );
    expect(
      buildVidsyncStreamsUrl("https://shard.example", {
        mediaType: "tv",
        tmdbId: 60572,
        seasonNumber: 1,
        episodeNumber: 2,
      }),
    ).toBe(
      "https://shard.example/api/core/streams?type=tv&id=60572&season=1&episode=2&audio=english",
    );
  });

  it("keeps the tallest direct English file and drops Japanese", () => {
    expect(
      pickVidsyncEnglishSource({
        sources: [
          {
            url: "https://img.hscow.com/hls/title/480/index.m3u8",
            quality: "480p",
            audioLanguage: "en",
          },
          english720,
          {
            url: "https://vidsync-shard.vs-deals34.workers.dev/api/netmirror/master.m3u8",
            quality: "1080p",
            audioLanguage: "en",
            label: "NetMirror",
          },
          {
            url: "https://img.hscow.com/hls/title/1080/index.m3u8",
            quality: "1080p",
            label: "Castle [Japanese · 1080p]",
            audioLanguage: "ja",
          },
        ],
      }),
    ).toEqual({
      streamUrl: "https://img.hscow.com/hls/title/720/index.m3u8",
      referer: "https://api.hlowb.com/",
      maxVideoHeight: 720,
    });
  });

  it("rejects a list with no English file", () => {
    expect(
      pickVidsyncEnglishSource({
        sources: [
          {
            url: "https://img.hscow.com/hls/title/1080/index.m3u8",
            quality: "1080p",
            audioLanguage: "ja",
          },
        ],
      }),
    ).toBeNull();
  });
});

describe("anikino embed", () => {
  it("requests the dub or the sub from the anime preference", () => {
    expect(
      buildAnikinoAnimeUrl(21, 1, {
        vidsrcApi: "1",
        animePreference: "dub",
      }),
    ).toBe("https://anikino.net/embed/anime/anilist-21/1?audio=dub");
    expect(
      buildAnikinoAnimeUrl(21, 3, {
        vidsrcApi: "1",
        animePreference: "sub",
      }),
    ).toBe("https://anikino.net/embed/anime/anilist-21/3?audio=sub");
  });
});

describe.runIf(process.env.VIDSYNC_LIVE === "1")("vidsync live", () => {
  it("returns an English stream for Spirited Away and Pokémon", async () => {
    const movie = await scrapeVidsync({ mediaType: "movie", tmdbId: 129 });
    const episode = await scrapeVidsync({
      mediaType: "tv",
      tmdbId: 60572,
      seasonNumber: 1,
      episodeNumber: 1,
    });
    expect(movie.ok && movie.defaultAudioLang).toBe("en");
    expect(episode.ok && episode.defaultAudioLang).toBe("en");
    if (movie.ok) expect(movie.maxVideoHeight ?? 0).toBeGreaterThanOrEqual(720);
    if (episode.ok)
      expect(episode.maxVideoHeight ?? 0).toBeGreaterThanOrEqual(720);
  }, 30_000);
});
