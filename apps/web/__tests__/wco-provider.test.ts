import { describe, expect, it } from "vitest";
import {
  DEFAULT_USER_AGENT,
  PRODUCT_USER_AGENT,
  userAgentForUpstreamUrl,
} from "@/lib/scrape/upstream-headers";
import {
  decodeWcoEmbedHtml,
  extractWcoEpisodeLinks,
  extractWcoStreams,
  isWcoUrl,
  wcoSeasonFromTitles,
} from "@/lib/scrape/anime/providers/wco";

describe("WCO provider", () => {
  it("uses WCO's media header only for its own hosts", () => {
    expect(userAgentForUpstreamUrl("https://u14.wcostream.com/getvid")).toBe(
      PRODUCT_USER_AGENT,
    );
    expect(PRODUCT_USER_AGENT).toBe("tvme");
    expect(
      userAgentForUpstreamUrl("https://wcostream.com.evil.test/video"),
    ).toBe(DEFAULT_USER_AGENT);
  });
  it("rejects endpoints outside provider-owned HTTPS hosts", () => {
    for (const url of [
      "http://embed.wcostream.com/",
      "https://wcostream.com.evil.test/",
      "https://localhost/",
      "https://user:pass@embed.wcostream.com/",
      "https://embed.wcostream.com:8443/",
    ])
      expect(isWcoUrl(url)).toBe(false);
    expect(isWcoUrl("https://neptun.wcostream.com/getvid")).toBe(true);
    expect(
      extractWcoStreams({ server: "https://localhost", enc: "abc" }),
    ).toEqual([]);
  });

  it("decodes the iframe without executing scraped JavaScript", () => {
    const iframe =
      '<iframe src="https://embed.wcostream.com/inc/embed/index.php"></iframe>';
    const values = [...iframe].map((char) =>
      Buffer.from(`abc${char.charCodeAt(0) + 1000}xyz`).toString("base64"),
    );
    const script = `var hTN = ${JSON.stringify(values)}; hTN.forEach(function JtI(value) { MoB += String.fromCharCode(parseInt(atob(value).replace(/\\D/g,'')) - 1000); });`;
    expect(decodeWcoEmbedHtml(script)).toContain(iframe);
    expect(decodeWcoEmbedHtml("var invalid = []; malicious();")).toBe(
      "var invalid = []; malicious();",
    );
  });

  it("takes only episode-list links with the exact episode and translation", () => {
    const html = `<a href="/show-episode-12-english-dubbed" class="dark-episode-item" data-lang="dub">12</a>
      <a href="/show-episode-120-english-dubbed" class="dark-episode-item" data-lang="dub">120</a>
      <a href="/unrelated-episode-12-english-dubbed">recent release</a>
      <a href="https://evil.test/show-episode-12-english-subbed" class="dark-episode-item" data-lang="sub">12</a>`;
    expect(extractWcoEpisodeLinks(html, 12)).toEqual({
      dub: "https://www.wco.tv/show-episode-12-english-dubbed",
    });
  });

  it("rejects ambiguous season-relative episode numbers", () => {
    const html = ["season-1", "season-2"]
      .map(
        (season) =>
          `<a class="dark-episode-item" data-lang="dub" href="/${season}-episode-12-english-dubbed">12</a>`,
      )
      .join("");
    expect(() => extractWcoEpisodeLinks(html, 12)).toThrow("ambiguous");
  });

  it("selects the requested season on a combined franchise page", () => {
    const html = `<a href="/show-episode-12-english-subbed" class="dark-episode-item" data-season="s1-0" data-lang="sub">12</a>
      <a href="/show-season-2-episode-12-english-subbed" class="dark-episode-item" data-season="s2-0" data-lang="sub">12</a>
      <a href="/show-season-2-special-episode-12-english-subbed" class="dark-episode-item" data-season="s2-0" data-lang="sub">special</a>
      <a href="/show-episode-12-english-dubbed" class="dark-episode-item" data-season="s1-0" data-lang="dub multi">12</a>
      <a href="/show-season-2-episode-12-english-dubbed" class="dark-episode-item" data-season="s2-0" data-lang="dub">12</a>`;
    expect(extractWcoEpisodeLinks(html, 12, 1)).toEqual({
      sub: "https://www.wco.tv/show-episode-12-english-subbed",
      dub: "https://www.wco.tv/show-episode-12-english-dubbed",
    });
    expect(extractWcoEpisodeLinks(html, 12, 2)).toEqual({
      sub: "https://www.wco.tv/show-season-2-episode-12-english-subbed",
      dub: "https://www.wco.tv/show-season-2-episode-12-english-dubbed",
    });
    expect(extractWcoEpisodeLinks(html, 12, 4, true)).toEqual({});
    expect(extractWcoEpisodeLinks(html, 12, 4)).toEqual({});
  });

  it("derives the season from AniList titles", () => {
    expect(wcoSeasonFromTitles(["Jujutsu Kaisen"])).toBeNull();
    expect(wcoSeasonFromTitles(["Jujutsu Kaisen 2nd Season"])).toBe(2);
    expect(wcoSeasonFromTitles(["JUJUTSU KAISEN Season 2"])).toBe(2);
    expect(wcoSeasonFromTitles(["Some Show Part 3"])).toBe(3);
  });

  it("ranks available qualities and rejects malformed tokens", () => {
    const streams = extractWcoStreams({
      server: "https://neptun.wcostream.com",
      fhd: "full_hd",
      hd: "high-def",
      enc: "sd",
      sub: "subtitle",
    });
    expect(streams.map((stream) => stream.label)).toEqual([
      "1080p",
      "720p",
      "576p",
    ]);
    expect(streams[0]?.url).toBe(
      "https://neptun.wcostream.com/getvid?evid=full_hd",
    );
    expect(
      extractWcoStreams({
        server: "https://neptun.wcostream.com",
        enc: "bad&token",
      }),
    ).toEqual([]);
  });
});
