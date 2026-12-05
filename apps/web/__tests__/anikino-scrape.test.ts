import { describe, expect, it } from "vitest";

import { scrapeAnimeProvider } from "@/lib/scrape/anime";
import {
  buildAnikinoEmbedPath,
  extractAnikinoActivationTicket,
} from "@/lib/scrape/anime/providers/anikino";
import {
  decodeScrapePlaybackToken,
  rewriteManifestPlaylist,
} from "@/lib/scrape/playback";
import { looksLikeHlsStreamUrl } from "@/lib/scrape/stream-url-patterns";

describe("anikino", () => {
  it("builds a dub or sub embed and reads the one-use ticket", () => {
    expect(buildAnikinoEmbedPath(21, 1, "dub")).toBe(
      "/embed/anime/anilist-21/1?audio=dub",
    );
    expect(buildAnikinoEmbedPath(21, 2, "sub")).toBe(
      "/embed/anime/anilist-21/2?audio=sub",
    );
    expect(
      extractAnikinoActivationTicket(
        'var activation = "ticket-1"; var next = 1;',
      ),
    ).toBe("ticket-1");
    expect(extractAnikinoActivationTicket("<html></html>")).toBeNull();
  });

  it("treats the disguised proxy playlist as HLS and keeps the session cookie", () => {
    const source = "https://anikino.net/api/m3u8-proxy?token=master";
    expect(looksLikeHlsStreamUrl(source)).toBe(true);
    const rewritten = rewriteManifestPlaylist(
      "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=1440x1080\n/api/m3u8-proxy?token=media\n",
      source,
      "https://anikino.net/",
      undefined,
      undefined,
      false,
      "aniko_sid=session",
    );
    const child = rewritten
      .split("\n")
      .find((line) => line.includes("/api/scrape/play/"));
    expect(child).toBeTruthy();
    const token = child?.match(/\/api\/scrape\/play\/([^/]+)\//)?.[1];
    expect(token).toBeTruthy();
    expect(decodeScrapePlaybackToken(token ?? "")).toMatchObject({
      cookies: "aniko_sid=session",
      url: "https://anikino.net/api/m3u8-proxy?token=media",
    });
  });
});

const segmentAt = (
  playlist: string,
  origin: string,
  minimumSeconds: number,
) => {
  const lines = playlist.split(/\r?\n/);
  let elapsed = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const duration = lines[index]?.match(/^#EXTINF:([\d.]+)/)?.[1];
    if (!duration) continue;
    const uri = lines[index + 1]?.trim();
    if (!uri || uri.startsWith("#")) continue;
    elapsed += Number(duration);
    if (elapsed >= minimumSeconds) return new URL(uri, origin).toString();
  }
  return null;
};

describe.runIf(process.env.ANIKINO_LIVE === "1")("anikino live", () => {
  it("plays a dub and fetches a segment two minutes in", async () => {
    const result = await scrapeAnimeProvider("anikino", {
      anilistId: 21,
      episodeNumber: 1,
      translationType: "dub",
    });
    if (!result.ok) throw new Error(result.error);
    expect(result.cookies?.startsWith("aniko_sid=")).toBe(true);
    const headers = {
      Cookie: result.cookies ?? "",
      Referer: "https://anikino.net/",
    };
    const masterResponse = await fetch(result.streamUrl, { headers });
    const master = await masterResponse.text();
    expect(masterResponse.status).toBe(200);
    expect(master.startsWith("#EXTM3U")).toBe(true);
    const mediaUrl = master
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.startsWith("/api/m3u8-proxy"));
    expect(mediaUrl).toBeTruthy();
    const mediaResponse = await fetch(
      new URL(mediaUrl ?? "", result.streamUrl),
      {
        headers,
      },
    );
    const media = await mediaResponse.text();
    expect(mediaResponse.status).toBe(200);
    expect(media.includes("#EXT-X-ENDLIST")).toBe(true);
    const segmentUrl = segmentAt(media, result.streamUrl, 120);
    expect(segmentUrl).toBeTruthy();
    const segment = await fetch(segmentUrl ?? "", { headers });
    const bytes = new Uint8Array(await segment.arrayBuffer());
    expect(segment.status).toBe(200);
    expect(bytes.length).toBeGreaterThan(10_000);
    expect(bytes[0]).toBe(0x47);
  }, 60_000);
});
