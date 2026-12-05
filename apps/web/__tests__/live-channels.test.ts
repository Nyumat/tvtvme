import { afterEach, describe, expect, it, vi } from "vitest";

import { getLiveChannels } from "@/lib/live/live-channels";
import { resetOpenStreamRegistry } from "@/lib/live/open-stream-registry";

vi.mock("@/lib/live/preview-upstream", () => ({
  shouldUseLivePreviewUpstream: () => false,
  fetchLiveGuideFromPreview: async () => {
    throw new Error("preview disabled");
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  resetOpenStreamRegistry();
});

describe("live channel guide loading", () => {
  it("merges TVNow into supplemental open playlists", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);

        if (url.includes("tvnow.st/api/channels")) {
          return Response.json({
            ok: true,
            channels: [
              {
                slug: "abc",
                name: "ABC TVNow",
                category: "News",
                logo: "/logo/abc",
                playback:
                  "https://cache0.wonvt.st/live/01qdodh1lghijw0ls22qa/master.m3u8",
              },
            ],
          });
        }

        if (url.includes("streams/us_xumo.m3u")) {
          return new Response(
            '#EXTM3U\n#EXTINF:-1 group-title="Entertainment",Xumo Extra\nhttps://live.example.com/xumo.m3u8\n',
          );
        }

        throw new Error(`unexpected fetch: ${url}`);
      }),
    );

    const guide = await getLiveChannels("supplemental");
    const names = guide.channels.map((channel) => channel.name);

    expect(names).toContain("ABC TVNow");
    expect(names).toContain("Xumo Extra");
    expect(guide.guideComplete).toBe(true);
  });
});
