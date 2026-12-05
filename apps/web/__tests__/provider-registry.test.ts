import { describe, expect, it } from "vitest";

import {
  ANIME_PLAYBACK_SCRAPE_PROVIDER_ORDER,
  ANIME_SCRAPE_PROVIDER_ORDER,
  dualCapabilityEmbedProviderIds,
  embedOnlyProviderIds,
  isTmdbScrapeProvider,
  TMDB_SCRAPE_PROVIDER_ORDER,
} from "@/lib/providers/registry";

describe("provider registry", () => {
  it("keeps TMDB scrape order aligned with embed overlap ids", () => {
    for (const id of TMDB_SCRAPE_PROVIDER_ORDER) {
      expect(isTmdbScrapeProvider(id)).toBe(true);
    }
  });

  it("lists embed-only providers not in the scrape chain", () => {
    expect(embedOnlyProviderIds()).toEqual([
      "vidsrc",
      "vidsrc-mirror",
      "vidfast",
      "vidcore",
      "vidlux",
      "hentaini",
    ]);
  });

  it("keeps Direct first and unreliable TMDB scrape providers last", () => {
    const order = TMDB_SCRAPE_PROVIDER_ORDER;
    expect(order[0]).toBe("direct");
    expect(order[1]).toBe("cineruv");
    expect(order[2]).toBe("vidzee");
    expect(order).not.toContain("hexa");
    expect(order).not.toContain("vidsrc");
    expect(order.at(-1)).toBe("2embed");
    expect(order).not.toContain("vixsrc");
    expect(order).not.toContain("vidfast");
    expect(order).not.toContain("vidcore");
    expect(order).not.toContain("vidup");
    expect(order).toContain("vidsync");
    expect(order.indexOf("vidsync")).toBe(order.indexOf("vidzee") + 1);
    expect(order).toContain("vidlink");
    expect(order.indexOf("vidlink")).toBeGreaterThan(order.indexOf("bingr"));
    expect(order.indexOf("vidlink")).toBeLessThan(order.indexOf("vidnest"));
  });

  it("lists dual-capability providers for embed sub-picker", () => {
    expect(dualCapabilityEmbedProviderIds()).toEqual([
      "vidnest",
      "2embed",
      "vidlink",
    ]);
  });

  it("keeps embed-only providers outside scrape chains", () => {
    expect(TMDB_SCRAPE_PROVIDER_ORDER).not.toContain("vixsrc");
    expect(ANIME_SCRAPE_PROVIDER_ORDER).not.toContain("hentaini");
    expect(ANIME_SCRAPE_PROVIDER_ORDER).not.toContain("animepahe");
    expect(ANIME_SCRAPE_PROVIDER_ORDER).not.toContain("anikuro");
    expect(ANIME_SCRAPE_PROVIDER_ORDER).not.toContain("animestream");
    expect(embedOnlyProviderIds()).toEqual(
      expect.arrayContaining(["hentaini"]),
    );
    expect(embedOnlyProviderIds()).not.toContain("vixsrc");
    expect(embedOnlyProviderIds()).not.toContain("111movies");
    expect(embedOnlyProviderIds()).not.toContain("1embed");
    expect(embedOnlyProviderIds()).not.toContain("superembed");
  });

  it("keeps anime scrape providers separate from TMDB scrape ids", () => {
    const tmdbIds = new Set<string>(TMDB_SCRAPE_PROVIDER_ORDER);
    for (const id of ANIME_SCRAPE_PROVIDER_ORDER) {
      expect(tmdbIds.has(id)).toBe(false);
    }
  });

  it("chains anime and tmdb providers for anime playback scrape", () => {
    expect(
      ANIME_PLAYBACK_SCRAPE_PROVIDER_ORDER.slice(
        0,
        ANIME_SCRAPE_PROVIDER_ORDER.length,
      ),
    ).toEqual([...ANIME_SCRAPE_PROVIDER_ORDER]);
    expect(
      ANIME_PLAYBACK_SCRAPE_PROVIDER_ORDER.slice(
        ANIME_SCRAPE_PROVIDER_ORDER.length,
      ),
    ).toEqual([...TMDB_SCRAPE_PROVIDER_ORDER]);
  });
});
