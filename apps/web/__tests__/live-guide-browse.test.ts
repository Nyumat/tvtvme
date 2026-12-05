import { describe, expect, it } from "vitest";

import {
  browseFacetOptions,
  filterLiveChannels,
} from "@/lib/live/guide-browse";
import type { LiveChannel } from "@/lib/live/types";

const channel = (
  overrides: Partial<LiveChannel> & Pick<LiveChannel, "id" | "name">,
): LiveChannel => ({
  category: "news",
  categoryName: "News",
  country: "US",
  logoUrl: null,
  playUrl: "/api/live/play/test/asset.m3u8",
  sourceUrl: `https://live.example.com/${overrides.id}.m3u8`,
  sourceHost: "live.example.com",
  availability: "ready",
  unavailableReason: null,
  kind: "channel",
  startsAt: null,
  label: overrides.provider ?? "IPTV",
  provider: "IPTV",
  searchText: `${overrides.name} ${overrides.provider ?? "iptv"}`.toLowerCase(),
  ...overrides,
});

describe("live guide browse", () => {
  const channels = [
    channel({ id: "cnn", name: "CNN", provider: "IPTV", country: "US" }),
    channel({
      id: "cbc",
      name: "CBC",
      provider: "FreeTVGarden",
      country: "CA",
      category: "entertainment",
      categoryName: "Entertainment",
      programs: [
        {
          id: "p",
          title: "News",
          startsAt: "2026-11-16T00:00:00Z",
          endsAt: "2026-11-16T01:00:00Z",
          episodeTitle: null,
          description: null,
        },
      ],
    }),
    channel({
      id: "room",
      name: "Sakura",
      provider: "SHOWROOM",
      country: "JP",
      searchText: "sakura showroom",
    }),
  ];

  it("filters by provider, country, guide data, and favorites", () => {
    const matches = filterLiveChannels(channels, {
      query: "",
      category: "all",
      provider: "FreeTVGarden",
      country: "CA",
      epgOnly: true,
      favoritesOnly: true,
      recentsOnly: false,
      favoriteIds: new Set(["cbc"]),
      recentIds: [],
      sort: "name",
    });

    expect(matches.map((item) => item.id)).toEqual(["cbc"]);
  });

  it("searches provider names and keeps recent order", () => {
    const matches = filterLiveChannels(channels, {
      query: "show",
      category: "all",
      provider: "all",
      country: "all",
      epgOnly: false,
      favoritesOnly: false,
      recentsOnly: true,
      favoriteIds: new Set(),
      recentIds: ["room", "cnn"],
      sort: "schedule",
    });

    expect(matches.map((item) => item.id)).toEqual(["room"]);
  });

  it("counts providers from the full list", () => {
    expect(browseFacetOptions(channels, "provider")).toEqual([
      ["FreeTVGarden", 1],
      ["IPTV", 1],
      ["SHOWROOM", 1],
    ]);
  });
});
