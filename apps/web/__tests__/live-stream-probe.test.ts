import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  isAllowedOpenStreamUrl,
  resetOpenStreamRegistry,
} from "@/lib/live/open-stream-registry";
import { decodeLiveStreamToken } from "@/lib/live/playback";
import {
  resetLiveProbeCache,
  retainProbedChannels,
} from "@/lib/live/probe-streams";
import type { LiveChannel } from "@/lib/live/types";

const tsSegment = () =>
  new Response(Uint8Array.from([0x47, 0x00, 0x11, 0x00]), {
    status: 200,
    headers: { "content-type": "video/mp2t" },
  });

const channel = (sourceUrl: string, name = "Sonic"): LiveChannel => ({
  id: `ch-${name}`,
  name,
  category: "entertainment",
  categoryName: "Entertainment",
  country: "US",
  logoUrl: null,
  playUrl: "/api/live/play/pending/asset.m3u8",
  sourceUrl,
  sourceHost: new URL(sourceUrl).hostname,
  availability: "ready",
  unavailableReason: null,
  kind: "channel",
  startsAt: null,
  label: "FreeTVGarden",
  provider: "FreeTVGarden",
  searchText: name,
});

const tokenOf = (playUrl: string | null) => playUrl?.split("/").at(-2) ?? "";

afterEach(() => {
  vi.unstubAllGlobals();
  resetOpenStreamRegistry();
  resetLiveProbeCache();
});

describe("live stream probe", () => {
  it("drops a channel whose playlist is gone", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("missing", { status: 404 })),
    );

    const kept = await retainProbedChannels(
      [channel("https://dead.example/master.m3u8")],
      { cacheFile: null },
    );

    expect(kept).toEqual([]);
    expect(isAllowedOpenStreamUrl("https://dead.example/master.m3u8")).toBe(
      false,
    );
  });

  it("keeps a media playlist once a segment is real video", async () => {
    const source = "https://cdn.example/live.m3u8";
    const segment = "https://seg.example/a.ts";

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);

        if (url === source) {
          return new Response(`#EXTM3U\n#EXTINF:6,\n${segment}\n`);
        }

        if (url === segment) {
          return tsSegment();
        }

        throw new Error(`unexpected fetch: ${url}`);
      }),
    );

    const kept = await retainProbedChannels([channel(source)], {
      cacheFile: null,
    });

    expect(kept).toHaveLength(1);
    expect(kept[0]?.sourceUrl).toBe(source);
    expect(decodeLiveStreamToken(tokenOf(kept[0]?.playUrl ?? null))).toBe(
      source,
    );
    expect(isAllowedOpenStreamUrl(segment)).toBe(true);
  });

  it("pins a lower rendition when the top segment is not video", async () => {
    const master = "https://cdn.example/master.m3u8";
    const high = "https://cdn.example/hi.m3u8";
    const low = "https://cdn.example/lo.m3u8";
    const lowSegment = "https://seg.example/lo.ts";

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);

        if (url === master) {
          return new Response(
            [
              "#EXTM3U",
              "#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720",
              high,
              "#EXT-X-STREAM-INF:BANDWIDTH=600000,RESOLUTION=640x360",
              low,
            ].join("\n"),
          );
        }

        if (url === high) {
          return new Response(
            "#EXTM3U\n#EXTINF:4,\nhttps://cdn.example/hi.ts\n",
          );
        }

        if (url === "https://cdn.example/hi.ts") {
          return new Response("<html>nope</html>", {
            status: 200,
            headers: { "content-type": "text/html" },
          });
        }

        if (url === low) {
          return new Response(`#EXTM3U\n#EXTINF:4,\n${lowSegment}\n`);
        }

        if (url === lowSegment) {
          return tsSegment();
        }

        throw new Error(`unexpected fetch: ${url}`);
      }),
    );

    const kept = await retainProbedChannels([channel(master, "Downgrade")], {
      cacheFile: null,
    });

    expect(kept).toHaveLength(1);
    expect(kept[0]?.sourceUrl).toBe(low);
    expect(decodeLiveStreamToken(tokenOf(kept[0]?.playUrl ?? null))).toBe(low);
    expect(isAllowedOpenStreamUrl(lowSegment)).toBe(true);
  });

  it("registers a cross-host segment and leaves a working master adaptive", async () => {
    const master = "https://cdn.example/master.m3u8";
    const segment = "https://live-content.example/seg.ts";

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);

        if (url === master) {
          return new Response(
            [
              "#EXTM3U",
              "#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720",
              "0.m3u8",
              "#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360",
              "1.m3u8",
            ].join("\n"),
          );
        }

        if (url === "https://cdn.example/0.m3u8") {
          return new Response(
            `#EXTM3U\n#EXTINF:6,\n${segment}\nhttps://hls-beacons.example/hit\n`,
          );
        }

        if (url === segment) {
          return tsSegment();
        }

        throw new Error(`unexpected fetch: ${url}`);
      }),
    );

    const kept = await retainProbedChannels([channel(master)], {
      cacheFile: null,
    });

    expect(kept[0]?.sourceUrl).toBe(master);
    expect(isAllowedOpenStreamUrl(segment)).toBe(true);
    expect(isAllowedOpenStreamUrl("https://cdn.example/0.m3u8")).toBe(true);
    expect(isAllowedOpenStreamUrl("https://hls-beacons.example/hit")).toBe(
      false,
    );
  });

  it("replays a cached probe without fetching and re-registers the stream", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "tvtvme-probe-"));
    const cacheFile = path.join(directory, "cache.json");
    const source = "https://cdn.example/cached.m3u8";
    const segment = "https://seg.example/cached.ts";
    let fetches = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        fetches += 1;
        const url = String(input);

        if (url === source) {
          return new Response(`#EXTM3U\n#EXTINF:6,\n${segment}\n`);
        }

        if (url === segment) {
          return tsSegment();
        }

        throw new Error(`unexpected fetch: ${url}`);
      }),
    );

    try {
      const first = await retainProbedChannels([channel(source, "Cached")], {
        cacheFile,
      });
      expect(first).toHaveLength(1);
      const fetchesAfterFirst = fetches;

      resetOpenStreamRegistry();
      resetLiveProbeCache();
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          throw new Error("cache hit should not fetch");
        }),
      );

      const second = await retainProbedChannels([channel(source, "Cached")], {
        cacheFile,
      });

      expect(fetches).toBe(fetchesAfterFirst);
      expect(second[0]?.sourceUrl).toBe(source);
      expect(isAllowedOpenStreamUrl(segment)).toBe(true);
      expect(decodeLiveStreamToken(tokenOf(second[0]?.playUrl ?? null))).toBe(
        source,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("returns channels still waiting when the probe deadline hits", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            setTimeout(() => {
              resolve(new Response("missing", { status: 404 }));
            }, 300);
          }),
      ),
    );

    const started = Date.now();
    const kept = await retainProbedChannels(
      [
        channel("https://slow.example/a.m3u8", "Slow A"),
        channel("https://slow.example/b.m3u8", "Slow B"),
      ],
      { cacheFile: null, concurrency: 1, deadlineMs: 40 },
    );

    expect(Date.now() - started).toBeLessThan(250);
    expect(kept.map((item) => item.name).sort()).toEqual(["Slow A", "Slow B"]);
  });
});
