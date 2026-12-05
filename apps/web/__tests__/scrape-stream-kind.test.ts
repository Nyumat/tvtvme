import { describe, expect, it } from "vitest";

import {
  buildScrapePlayUrl,
  decodeScrapePlaybackToken,
  extractScrapePlaybackTokenFromPlayUrl,
  resolveDashTemplateUrl,
  rewriteDashManifest,
} from "@/lib/scrape/playback";
import {
  buildDirectMediaPlayerSrc,
  buildScrapeMediaPlayerSrc,
  inferScrapeStreamKind,
} from "@/lib/scrape/stream-kind";

describe("scrape stream kind helpers", () => {
  it("builds Vidstack src objects for dash and mp4", () => {
    const playUrl = "/api/scrape/play/token/asset.mpd";

    expect(buildScrapeMediaPlayerSrc(playUrl, "hls")).toEqual({
      src: playUrl,
      type: "application/vnd.apple.mpegurl",
    });
    expect(buildScrapeMediaPlayerSrc(playUrl, "dash")).toEqual({
      src: playUrl,
      type: "application/dash+xml",
    });
    expect(buildScrapeMediaPlayerSrc(playUrl, "mp4")).toEqual({
      src: playUrl,
      type: "video/mp4",
    });
  });

  it("rewrites dash manifest segment URLs through the playback proxy", () => {
    const manifestUrl = "https://cdn.example.com/stream/episode.mpd";
    const manifest = `<?xml version="1.0"?>
<MPD>
  <Period>
    <AdaptationSet>
      <SegmentTemplate media="segments/$Number$.m4s" initialization="init.mp4" />
      <BaseURL>https://cdn.example.com/stream/</BaseURL>
    </AdaptationSet>
  </Period>
</MPD>`;

    const rewritten = rewriteDashManifest(
      manifest,
      manifestUrl,
      "https://animeonsen.xyz",
    );

    expect(rewritten).toContain("?dash-template-0=$Number$");
    expect(rewritten).toContain(
      buildScrapePlayUrl({
        url: "https://cdn.example.com/stream/init.mp4",
        referer: "https://animeonsen.xyz",
      }),
    );
    expect(rewritten).toContain(
      buildScrapePlayUrl({
        url: "https://cdn.example.com/stream/",
        referer: "https://animeonsen.xyz",
      }),
    );
  });

  it("preserves AnimeOnsen-style $Number%08d$ templates across proxy rewrite", () => {
    const manifestUrl =
      "https://cdn.animeonsen.xyz/video/mp4-dash/Q8yZuiOeiJf78tO3/1/manifest.mpd";
    const manifest = `<MPD><SegmentTemplate initialization="stream_init$RepresentationID$.m4s" media="$RepresentationID$-seg_$Number%08d$.m4s" /></MPD>`;
    const rewritten = rewriteDashManifest(
      manifest,
      manifestUrl,
      "https://www.animeonsen.xyz/",
    );
    const parsed = new DOMParser().parseFromString(
      rewritten,
      "application/xml",
    );
    expect(parsed.querySelector("parsererror")).toBeNull();
    const mediaUrl = parsed
      .querySelector("SegmentTemplate")
      ?.getAttribute("media");

    expect(mediaUrl).toContain("dash-template-0=$RepresentationID$");
    expect(mediaUrl).toContain("dash-template-1=$Number%08d$");

    const substituted = mediaUrl!
      .replaceAll("$RepresentationID$", "0")
      .replaceAll("$Number%08d$", "00000001");
    const token = extractScrapePlaybackTokenFromPlayUrl(substituted);
    const playback = token ? decodeScrapePlaybackToken(token) : null;

    expect(playback).not.toBeNull();
    expect(
      resolveDashTemplateUrl(
        playback!.url,
        `http://localhost:3000${substituted}`,
      ),
    ).toBe(
      "https://cdn.animeonsen.xyz/video/mp4-dash/Q8yZuiOeiJf78tO3/1/0-seg_00000001.m4s",
    );
  });

  it("infers dash stream kind from proxied mpd play URLs", () => {
    expect(inferScrapeStreamKind("/api/scrape/play/token/asset.mpd")).toBe(
      "dash",
    );
    expect(
      inferScrapeStreamKind("/api/scrape/play/token/asset.m3u8", "hls"),
    ).toBe("hls");
  });

  it("rejects unsafe dash template substitutions", () => {
    expect(
      resolveDashTemplateUrl(
        "https://cdn.example.com/$RepresentationID$/segment.m4s",
        "http://localhost:3000/proxy?dash-template-0=%2F%2Fevil.example",
      ),
    ).toBe("https://cdn.example.com/$RepresentationID$/segment.m4s");
  });

  it("uses mpd and mp4 asset suffixes in play URLs", () => {
    expect(
      buildScrapePlayUrl({ url: "https://cdn.example.com/video.mpd" }),
    ).toMatch(/asset\.mpd$/);
    expect(
      buildScrapePlayUrl({ url: "https://cdn.example.com/video.mp4" }),
    ).toMatch(/asset\.mp4$/);
  });
});

describe("Direct Vidstack source attachment", () => {
  it("selects the video provider for an extensionless media route", () => {
    const url = "/api/direct/media?file=movie";
    expect(buildDirectMediaPlayerSrc(url, "vidstack-direct")).toEqual({
      src: url,
      type: "video/mp4",
    });
    expect(
      buildDirectMediaPlayerSrc(url, "vidstack-direct", "video/webm"),
    ).toEqual({ src: url, type: "video/webm" });
  });

  it("uses the progressive transcode output type even for a Matroska input", () => {
    const url = "/api/direct/transcode/stream?file=movie";
    expect(
      buildDirectMediaPlayerSrc(url, "vidstack-direct", "video/x-matroska"),
    ).toEqual({ src: url, type: "video/mp4" });
  });
});
