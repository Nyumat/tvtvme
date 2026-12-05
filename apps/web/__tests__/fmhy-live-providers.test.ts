import { afterEach, describe, expect, it, vi } from "vitest";

import {
  channelsFromFamelackPayload,
  channelsFromJestPayload,
  channelsFromShowroomPayload,
  channelsFromTvExplorerPayload,
  koryoLiveChannels,
  loadFmhySupplementalChannels,
} from "@/lib/live/fmhy-providers";
import {
  getOpenStreamPlaybackConfig,
  resetOpenStreamRegistry,
} from "@/lib/live/open-stream-registry";

afterEach(() => {
  vi.unstubAllGlobals();
  resetOpenStreamRegistry();
});

describe("FMHY live providers", () => {
  it("keeps direct HLS news feeds and drops YouTube and data URLs", () => {
    const channels = channelsFromJestPayload([
      {
        id: "aljazeera",
        name: "Al Jazeera",
        country: "Qatar",
        src: "https://live.example.com/aje/index.m3u8",
      },
      {
        id: "abc",
        name: "ABC News",
        country: "Australia",
        src: "https://abc.example.com/out/v1/news/index",
      },
      {
        id: "france24",
        name: "France 24",
        country: "France",
        src: "https://www.youtube.com/watch?v=abc",
      },
      {
        id: "wion",
        name: "WION",
        country: "India",
        src: "data:application/vnd.apple.mpegurl,abc",
      },
    ]);

    expect(channels.map((channel) => channel.id)).toEqual([
      "jest-aljazeera",
      "jest-abc",
    ]);
    expect(channels[0]?.provider).toBe("TV.Jest");
    expect(channels[0]?.category).toBe("news");
    expect(channels[1]?.playUrl).toBeTruthy();
  });

  it("skips geo-blocked Famelack rows and non-HLS streams", () => {
    const channels = channelsFromFamelackPayload([
      {
        nanoid: "open-1",
        name: "Open News",
        country: "us",
        isGeoBlocked: false,
        sources: {
          streams: ["https://live.example.com/open/playlist.m3u8"],
        },
      },
      {
        nanoid: "blocked-1",
        name: "Blocked",
        country: "us",
        isGeoBlocked: true,
        sources: {
          streams: ["https://live.example.com/blocked/playlist.m3u8"],
        },
      },
      {
        nanoid: "mp4-1",
        name: "Clip",
        country: "ca",
        sources: { streams: ["https://cdn.example.com/clip.mp4"] },
      },
    ]);

    expect(channels).toHaveLength(1);
    expect(channels[0]).toMatchObject({
      id: "famelack-open-1",
      country: "US",
      provider: "Famelack",
    });
  });

  it("dedupes SHOWROOM rooms and keeps the default HLS URL", () => {
    const channels = channelsFromShowroomPayload({
      onlives: [
        {
          lives: [
            {
              room_id: 7,
              main_name: "Sakura",
              image: "https://img.example.com/sakura.jpg",
              streaming_url_list: [
                {
                  url: "https://cdn.example.com/low.m3u8",
                  quality: 100,
                  type: "hls",
                },
                {
                  url: "https://cdn.example.com/default.m3u8",
                  quality: 200,
                  type: "hls",
                  is_default: true,
                },
              ],
            },
          ],
        },
        {
          lives: [
            {
              room_id: 7,
              main_name: "Sakura duplicate",
              streaming_url_list: [
                {
                  url: "https://cdn.example.com/other.m3u8",
                  type: "hls",
                },
              ],
            },
          ],
        },
      ],
    });

    expect(channels).toHaveLength(1);
    expect(channels[0]).toMatchObject({
      id: "showroom-7",
      country: "JP",
      provider: "SHOWROOM",
      sourceUrl: "https://cdn.example.com/default.m3u8",
      logoUrl: "https://img.example.com/sakura.jpg",
    });
  });

  it("keeps US and CA TV Explorer rows and registers referer", () => {
    const channels = channelsFromTvExplorerPayload({
      "News.us.HD": [
        "Example News",
        "https://img.example.com/news.png",
        0,
        "US",
        "eng",
        [
          ["720p", "https://cdn.example.com/720.m3u8", "", ""],
          [
            "1080p",
            "https://cdn.example.com/1080.m3u8",
            "https://tvexplorer.live/",
            "ExampleAgent/1",
          ],
        ],
        0,
      ],
      "Skip.nl.SD": [
        "Dutch",
        "https://img.example.com/nl.png",
        0,
        "NL",
        "nld",
        [["720p", "https://cdn.example.com/nl.m3u8", "", ""]],
        0,
      ],
    });

    expect(channels.map((channel) => channel.name)).toEqual(["Example News"]);
    expect(channels[0]?.sourceUrl).toBe("https://cdn.example.com/1080.m3u8");
    expect(
      getOpenStreamPlaybackConfig("https://cdn.example.com/1080.m3u8"),
    ).toEqual({
      referer: "https://tvexplorer.live/",
      userAgent: "ExampleAgent/1",
    });
  });

  it("registers the NK News referer on the static Koryo feeds", () => {
    const channels = koryoLiveChannels();

    expect(channels.map((channel) => channel.id)).toEqual([
      "koryo-kctv",
      "koryo-ryongnamsan",
      "koryo-sports",
      "koryo-intchoson",
      "koryo-nknews",
    ]);
    expect(
      channels.every((channel) => channel.label?.includes("Not 24/7")),
    ).toBe(true);
    expect(
      getOpenStreamPlaybackConfig(
        "https://streamer.nknews.org/tvhls/stream.m3u8",
      )?.referer,
    ).toBe("https://kcnawatch.org/");
  });

  it("still returns Koryo when every remote catalog fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );

    const channels = await loadFmhySupplementalChannels();

    expect(channels.map((channel) => channel.provider)).toEqual([
      "Koryo",
      "Koryo",
      "Koryo",
      "Koryo",
      "Koryo",
    ]);
  });
});
