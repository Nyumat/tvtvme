import { afterEach, describe, expect, it, vi } from "vitest";
import { loadLiveChannelsFromOpenPlaylists } from "@/lib/live/open-playlists";
import { resetOpenStreamRegistry } from "@/lib/live/open-stream-registry";

const supplementalSample = (name: string) =>
  `#EXTM3U\n#EXTINF:-1 group-title="Entertainment",${name}\nhttps://live.example.com/${name.toLowerCase().replace(/\s+/g, "-")}.m3u8\n`;

afterEach(() => {
  vi.unstubAllGlobals();
  resetOpenStreamRegistry();
});

describe("open playlist supplemental FAST sources", () => {
  it("loads iptv-org Xumo, STIRR, and DistroTV stream lists", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);

        if (url.includes("streams/us_xumo.m3u")) {
          return new Response(supplementalSample("Xumo Test"));
        }

        if (url.includes("streams/us_stirr.m3u")) {
          return new Response(supplementalSample("STIRR Test"));
        }

        if (url.includes("streams/us_distro.m3u")) {
          return new Response(supplementalSample("Distro Test"));
        }

        if (url.includes("freetvgarden-data-v2") && url.includes("/us.m3u")) {
          return new Response(supplementalSample("Garden US"));
        }

        if (url.includes("freetvgarden-data-v2") && url.includes("/ca.m3u")) {
          return new Response(supplementalSample("Garden CA"));
        }

        return new Response("#EXTM3U\n");
      }),
    );

    const guide = await loadLiveChannelsFromOpenPlaylists({
      supplemental: true,
      resetRegistry: true,
    });

    const names = guide.channels.map((channel) => channel.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "Xumo Test",
        "STIRR Test",
        "Distro Test",
        "Garden US",
        "Garden CA",
      ]),
    );
    expect(
      guide.channels.some(
        (channel) =>
          channel.provider === "FreeTVGarden" && channel.country === "CA",
      ),
    ).toBe(true);
    expect(
      guide.channels.some((channel) => channel.label?.includes("Xumo")),
    ).toBe(true);
    expect(
      guide.channels.some((channel) => channel.label?.includes("STIRR")),
    ).toBe(true);
    expect(
      guide.channels.some((channel) => channel.label?.includes("DistroTV")),
    ).toBe(true);
  });
});
