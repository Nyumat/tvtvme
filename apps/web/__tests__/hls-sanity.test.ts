import { afterEach, describe, expect, it, vi } from "vitest";

import {
  isBaitHlsPlaylist,
  isPlayableHlsStream,
} from "@/lib/scrape/anime/hls-sanity";
import { scrapeFetch } from "@/lib/scrape/fetch";

vi.mock("@/lib/scrape/fetch", () => ({
  scrapeFetch: vi.fn(),
  cancelResponseBody: vi.fn(),
}));

describe("isBaitHlsPlaylist", () => {
  it("flags vivibebe ibyteimg decoys", () => {
    expect(
      isBaitHlsPlaylist(
        "#EXTM3U\n#EXTINF:11.3,\nhttps://p16-ad-sg.ibyteimg.com/obj/ad-site-i18n/x.ts\n",
      ),
    ).toBe(true);
  });

  it("flags image-segment decoys", () => {
    expect(isBaitHlsPlaylist("#EXTM3U\n#EXTINF:4.0,\nsegment-0001.png\n")).toBe(
      true,
    );
    expect(
      isBaitHlsPlaylist(
        "#EXTM3U\n#EXTINF:4.0,\nhttps://cdn.example/seg.jpg?x=1\n",
      ),
    ).toBe(true);
  });

  it("keeps real media playlists", () => {
    expect(
      isBaitHlsPlaylist(
        "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nindex-f1-v1-a1.m3u8\n",
      ),
    ).toBe(false);
    expect(
      isBaitHlsPlaylist("#EXTM3U\n#EXTINF:9.2,\nhttps://cdn.example/seg.ts\n"),
    ).toBe(false);
  });
});

describe("isPlayableHlsStream", () => {
  const master = "https://cdn.example/master.m3u8";
  const segment = "https://cdn.example/seg-1.ts";

  afterEach(() => {
    vi.mocked(scrapeFetch).mockReset();
  });

  it("probes the segment without downloading the master again", async () => {
    const playlist = `#EXTM3U\n#EXTINF:4.0,\n${segment}\n`;
    vi.mocked(scrapeFetch).mockImplementation(async (url) => {
      if (url === master) {
        return new Response(playlist, {
          status: 200,
          headers: { "content-type": "application/vnd.apple.mpegurl" },
        });
      }
      if (url === segment) {
        return new Response(Uint8Array.from([0x47, 0x00, 0x00]), {
          status: 206,
          headers: { "content-type": "video/mp2t" },
        });
      }
      throw new Error(`unexpected fetch ${url}`);
    });

    expect(await isPlayableHlsStream(master, "https://justanime.to/")).toBe(
      true,
    );

    const urls = vi.mocked(scrapeFetch).mock.calls.map((call) => call[0]);
    expect(urls.filter((url) => url === master)).toEqual([master]);
    expect(urls).toContain(segment);
  });

  it("stops after the bait playlist", async () => {
    vi.mocked(scrapeFetch).mockResolvedValue(
      new Response("#EXTM3U\n#EXTINF:4.0,\nsegment-0001.png\n", {
        status: 200,
      }),
    );

    expect(await isPlayableHlsStream(master, "https://vivibebe.site/")).toBe(
      false,
    );
    expect(scrapeFetch).toHaveBeenCalledTimes(1);
  });
});
