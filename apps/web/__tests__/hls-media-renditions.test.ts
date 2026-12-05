import { describe, expect, it } from "vitest";

import {
  countHlsMediaRenditions,
  maxHlsVideoHeight,
} from "@/lib/scrape/hls-media-renditions";

const MASTER = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",LANGUAGE="en",NAME="English",URI="audio/en.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",LANGUAGE="en",NAME="English",URI="subs/en.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=1280x720,CODECS="avc1.4d401f"
720p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1920x1080,CODECS="avc1.640028"
1080p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=854x480
480p/index.m3u8
`;

describe("maxHlsVideoHeight", () => {
  it("returns the highest advertised rendition height", () => {
    expect(maxHlsVideoHeight(MASTER)).toBe(1080);
  });

  it("returns 0 for media playlists without RESOLUTION", () => {
    expect(
      maxHlsVideoHeight(
        "#EXTM3U\n#EXTINF:10,\nseg0.ts\n#EXTINF:10,\nseg1.ts\n",
      ),
    ).toBe(0);
  });

  it("ignores order of renditions", () => {
    const asc = `#EXTM3U
#EXT-X-STREAM-INF:RESOLUTION=640x360
a.m3u8
#EXT-X-STREAM-INF:RESOLUTION=1920x1080
b.m3u8`;
    expect(maxHlsVideoHeight(asc)).toBe(1080);
  });
});

describe("countHlsMediaRenditions", () => {
  it("still counts audio and subtitle groups", () => {
    expect(countHlsMediaRenditions(MASTER, "AUDIO")).toBe(1);
    expect(countHlsMediaRenditions(MASTER, "SUBTITLES")).toBe(1);
  });
});
