import { GET } from "@/app/api/live/play/[token]/[asset]/route";
import { proxyLivePlayResponse } from "@/lib/live/preview-upstream";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildLiveChannelsResponse,
  dedupeLiveChannels,
  mergeLiveChannelGuides,
} from "@/lib/live/guide-utils";
import { loadLiveChannelsFromOpenPlaylists } from "@/lib/live/open-playlists";
import {
  isAllowedOpenStreamUrl,
  registerOpenStreamUrl,
  resetOpenStreamRegistry,
} from "@/lib/live/open-stream-registry";
import { pickDefaultLiveChannel } from "@/lib/live/defaults";
import { buildSamsungLiveChannels } from "@/lib/live/samsung-streams";
import {
  buildLivePlayUrl,
  decodeLiveStreamToken,
  encodeLiveStreamUrl,
  registerReachedLiveAssets,
  rewriteLivePlaylist,
} from "@/lib/live/playback";
import {
  dedupeLivePrograms,
  getProgramPosition,
  isProgramOnNow,
  sortListedScheduleFirst,
} from "@/lib/live/program-guide";
import type { LiveChannel, LiveProgram } from "@/lib/live/types";

vi.mock("@/lib/flags/site-flags-server", () => ({
  getSiteFlags: async () => ({ liveTvEnabled: true }),
}));
vi.mock("@/lib/live/preview-upstream", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/live/preview-upstream")>()),
  shouldUseLivePreviewUpstream: () => false,
}));

const program: LiveProgram = {
  id: "p1",
  title: "K-ON!",
  startsAt: "2026-10-10T08:30:00Z",
  endsAt: "2026-10-10T09:00:00Z",
  episodeTitle: null,
  description: null,
};
afterEach(() => {
  vi.unstubAllGlobals();
  resetOpenStreamRegistry();
});

describe("live stream refresh", () => {
  it("registers direct HTTPS playlist streams before checking availability", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            '#EXTM3U\n#EXTINF:-1 tvg-id="Test.us" group-title="News",Test\nhttps://live.example.com/playlist.m3u8\n',
          ),
      ),
    );
    const guide = await loadLiveChannelsFromOpenPlaylists({ bootstrap: true });
    const channel = guide.channels.find((item) => item.name === "Test");
    expect(channel?.availability).toBe("ready");
    expect(channel?.playUrl).toBe(
      buildLivePlayUrl("https://live.example.com/playlist.m3u8"),
    );
  });
  it("proxies relative rendition URIs and Pluto encryption keys", () => {
    const manifest = "https://cfd.prd.pluto.tv/master.m3u8";
    registerOpenStreamUrl(manifest);
    const key = "https://siloh-ns1.plutotv.net/content/key.key";
    const text = `#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,URI="subtitle/playlist.m3u8"\n#EXT-X-KEY:METHOD=AES-128,URI="${key}"\nvariant.m3u8\n`;
    const result = rewriteLivePlaylist(text, manifest);
    expect(result).toContain(`URI="${buildLivePlayUrl(key)}"`);
    expect(result).toContain(
      `URI="${buildLivePlayUrl("https://cfd.prd.pluto.tv/subtitle/playlist.m3u8")}"`,
    );
    expect(result).toContain(
      buildLivePlayUrl("https://cfd.prd.pluto.tv/variant.m3u8"),
    );
  });
  it("proxies a segment on a different CDN once the playlist names it", () => {
    const master = "https://cdn.example/master.m3u8";
    const segment = "https://live-content.example/seg.ts";
    registerOpenStreamUrl(master);
    const text = `#EXTM3U\n#EXTINF:6,\n${segment}\nhttps://hls-beacons.example/hit.ts\n`;
    registerReachedLiveAssets(text, master);
    expect(isAllowedOpenStreamUrl(segment)).toBe(true);
    expect(rewriteLivePlaylist(text, master)).toContain(
      buildLivePlayUrl(segment),
    );
    expect(isAllowedOpenStreamUrl("https://hls-beacons.example/hit.ts")).toBe(
      false,
    );
    const withBeaconDuration = `#EXTM3U\n#EXTINF:6,\n${segment}\n#EXTINF:1,\nhttps://hls-beacons.xumo.com/hlsstream/v1/beacon?url=1\n`;
    const stripped = rewriteLivePlaylist(withBeaconDuration, master);
    expect(stripped).toContain(buildLivePlayUrl(segment));
    expect(stripped).not.toContain("beacon");
    expect(stripped.match(/#EXTINF/g)).toHaveLength(1);
  });
  it("plays the Samsung anime block with Hunter x Hunter first", () => {
    const plutoHidive: LiveChannel = {
      id: "open-pluto-animexhidive",
      name: "ANIME x HIDIVE",
      category: "anime",
      categoryName: "Anime",
      country: "US",
      logoUrl: null,
      playUrl: "/pluto",
      sourceUrl: "https://pluto.example/hidive.m3u8",
      sourceHost: "pluto.example",
      availability: "ready",
      unavailableReason: null,
      kind: "channel",
      startsAt: null,
      label: "Pluto TV",
      searchText: "anime x hidive",
      programs: [program],
    };
    const cnn: LiveChannel = {
      ...plutoHidive,
      id: "cnn",
      name: "CNN",
      playUrl: "/cnn",
      sourceUrl: "https://example.com/cnn.m3u8",
      sourceHost: "example.com",
      programs: undefined,
      label: null,
    };
    const guide = dedupeLiveChannels([
      plutoHidive,
      cnn,
      ...buildSamsungLiveChannels(),
    ]);

    expect(guide.slice(0, 6).map((channel) => channel.name)).toEqual([
      "Hunter x Hunter",
      "Naruto",
      "ANIME x HIDIVE",
      "JoJo's Bizarre Adventure",
      "FilmRise Anime",
      "RetroCrush",
    ]);
    expect(guide[2]?.id).toBe("samsung-anime-x-hidive");
    expect(guide[2]?.programs).toEqual([program]);
    expect(
      guide.filter((channel) => channel.name === "ANIME x HIDIVE"),
    ).toHaveLength(1);
    expect(pickDefaultLiveChannel(guide)?.name).toBe("Hunter x Hunter");
  });
  it("accepts bounded session URLs while rejecting unrelated hosts", () => {
    const source = `https://cfd.prd.pluto.tv/master.m3u8?jwt=${"a".repeat(4000)}`;
    registerOpenStreamUrl(source);
    expect(decodeLiveStreamToken(encodeLiveStreamUrl(source))).toBe(source);
    expect(
      decodeLiveStreamToken(
        encodeLiveStreamUrl("https://localhost/private.key"),
      ),
    ).toBeNull();
    expect(decodeLiveStreamToken("a".repeat(16_385))).toBeNull();
  });
  it("replaces expired URLs when supplemental data updates an existing channel", () => {
    const channel: LiveChannel = {
      id: "open-pluto-us-test",
      name: "Test",
      category: "news",
      categoryName: "News",
      country: "US",
      logoUrl: null,
      playUrl: "/old",
      sourceUrl: "https://example.com/old.m3u8",
      sourceHost: "example.com",
      availability: "ready",
      unavailableReason: null,
      kind: "channel",
      startsAt: null,
      label: null,
      searchText: "test",
      programs: [program],
    };
    const merged = mergeLiveChannelGuides(
      buildLiveChannelsResponse([channel]),
      buildLiveChannelsResponse([
        {
          ...channel,
          playUrl: "/fresh",
          sourceUrl: "https://example.com/fresh.m3u8",
          programs: [],
        },
      ]),
    );
    expect(merged.channels).toHaveLength(1);
    expect(merged.channels[0].playUrl).toBe("/fresh");
  });
});
describe("program guide listings", () => {
  it("keeps one listing when two programmes share a start", () => {
    const plain: LiveProgram = {
      ...program,
      id: "618762-1794826800000",
      title: "Plain",
      startsAt: "2026-11-16T11:00:00.000Z",
      endsAt: "2026-11-16T12:00:00.000Z",
    };
    const listed = dedupeLivePrograms([
      plain,
      { ...plain, episodeTitle: "Director's cut" },
    ]);

    expect(listed).toHaveLength(1);
    expect(listed[0]?.episodeTitle).toBe("Director's cut");
  });
});

describe("program guide time boundaries", () => {
  it("clips programs at the visible window without changing actual times", () => {
    const start = Date.parse("2026-10-10T08:45:00Z");
    expect(getProgramPosition(program, start, start + 30 * 60_000)).toEqual({
      left: 0,
      width: 50,
    });
    expect(
      getProgramPosition(
        program,
        Date.parse(program.endsAt),
        start + 60 * 60_000,
      ),
    ).toBeNull();
  });
  it("treats the next program start as the previous program end", () => {
    expect(isProgramOnNow(program, Date.parse(program.startsAt))).toBe(true);
    expect(isProgramOnNow(program, Date.parse(program.endsAt))).toBe(false);
    expect(
      getProgramPosition(
        { ...program, endsAt: program.startsAt },
        0,
        Date.now(),
      ),
    ).toBeNull();
  });

  it("lists channels with a program in the window before channels with nothing", () => {
    const start = Date.parse("2026-10-10T08:00:00Z");
    const end = start + 2 * 60 * 60_000;
    const later: LiveProgram = {
      ...program,
      id: "later",
      startsAt: "2026-10-10T12:00:00Z",
      endsAt: "2026-10-10T12:30:00Z",
    };
    const base = {
      category: "news",
      categoryName: "News",
      country: "US",
      logoUrl: null,
      playUrl: "/play",
      sourceUrl: null,
      sourceHost: null,
      availability: "ready" as const,
      unavailableReason: null,
      kind: "channel" as const,
      startsAt: null,
      label: null,
      searchText: "channel",
    };
    const listed = {
      ...base,
      id: "listed",
      name: "Listed",
      programs: [program],
    };
    const empty = { ...base, id: "empty", name: "Empty", programs: [] };
    const outside = {
      ...base,
      id: "outside",
      name: "Outside",
      programs: [later],
    };
    const listedLater = {
      ...base,
      id: "listed-later",
      name: "Listed later",
      programs: [program],
    };

    expect(
      sortListedScheduleFirst(
        [listed, empty, outside, listedLater],
        start,
        end,
      ).map((channel) => channel.id),
    ).toEqual(["listed", "listed-later", "empty", "outside"]);
  });
});

describe("decoded proxy response lengths", () => {
  it("does not forward a compressed content length for a decoded key", async () => {
    const url = "https://siloh-ns1.plutotv.net/content/key.key";
    registerOpenStreamUrl(url);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(new Uint8Array(16), {
            headers: {
              "content-encoding": "gzip",
              "content-length": "37",
              "content-type": "application/octet-stream",
            },
          }),
      ),
    );
    const response = await GET(new Request("https://example.com/live"), {
      params: Promise.resolve({
        token: encodeLiveStreamUrl(url),
        asset: "asset",
      }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-length")).toBeNull();
    expect((await response.arrayBuffer()).byteLength).toBe(16);
  });
  it("also strips the compressed length when forwarding a preview response", async () => {
    const response = proxyLivePlayResponse(
      new Response(new Uint8Array(16), {
        headers: { "content-encoding": "gzip", "content-length": "37" },
      }),
    );
    expect(response.headers.get("content-length")).toBeNull();
    expect((await response.arrayBuffer()).byteLength).toBe(16);
  });
});
