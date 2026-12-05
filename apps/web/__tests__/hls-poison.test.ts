import { describe, expect, it } from "vitest";

import {
  isHevcOnlyHlsPlaylist,
  isPoisonedHlsPlaylistBody,
} from "@/lib/scrape/hls-poison";

describe("hls poison detection", () => {
  it("rejects tiktok ad segments masquerading as HLS", () => {
    const body = `#EXTM3U
#EXT-X-TARGETDURATION:10
#EXTINF:10.010,
https://p16-ttam-va.ibyteimg.com/origin/ad-site-i18n/202510135d0da864362497504c03b7ac
`;

    expect(isPoisonedHlsPlaylistBody(body)).toBe(true);
  });

  it("allows normal relative segment playlists", () => {
    const body = `#EXTM3U
#EXT-X-TARGETDURATION:6
#EXTINF:6.0,
segment-0.ts
`;

    expect(isPoisonedHlsPlaylistBody(body)).toBe(false);
  });

  it("rejects HEVC-only masters and keeps AVC or codec-less playlists", () => {
    expect(
      isHevcOnlyHlsPlaylist(`#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=478000,CODECS="hev1.1.6.L90.90,mp4a.40.2"
v0.m3u8
`),
    ).toBe(true);
    expect(
      isHevcOnlyHlsPlaylist(`#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=2000000,CODECS="avc1.42e01e,mp4a.40.2"
v0.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=800000,CODECS="hev1.1.6.L90.90,mp4a.40.2"
v1.m3u8
`),
    ).toBe(false);
    expect(
      isHevcOnlyHlsPlaylist(`#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360
https://cdn.example/360.m3u8
`),
    ).toBe(false);
  });
});
