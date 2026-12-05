import { afterEach, describe, expect, it, vi } from "vitest";

import { resetOpenStreamRegistry } from "@/lib/live/open-stream-registry";
import { buildLivePlayUrl } from "@/lib/live/playback";
import { loadLiveChannelsFromTvnow } from "@/lib/live/tvnow";

afterEach(() => {
  vi.unstubAllGlobals();
  resetOpenStreamRegistry();
});

describe("TVNow live guide", () => {
  it("maps FMHY-style JSON channels to playable live entries", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          ok: true,
          count: 1,
          categories: ["Entertainment"],
          channels: [
            {
              slug: "abc",
              name: "ABC",
              category: "Entertainment",
              logo: "/logo/abc",
              playback:
                "https://cache0.wonvt.st/live/01qdodh1lghijw0ls22qa/master.m3u8",
            },
          ],
        }),
      ),
    );

    const guide = await loadLiveChannelsFromTvnow();
    const channel = guide.channels.find((item) => item.id === "tvnow-abc");

    expect(channel?.availability).toBe("ready");
    expect(channel?.playUrl).toBe(
      buildLivePlayUrl(
        "https://cache0.wonvt.st/live/01qdodh1lghijw0ls22qa/master.m3u8",
      ),
    );
    expect(channel?.logoUrl).toBe("https://tvnow.st/logo/abc");
    expect(channel?.label).toBe("TVNow");
  });
});
