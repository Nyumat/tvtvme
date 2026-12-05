import { afterEach, describe, expect, it, vi } from "vitest";

const load = async (origin: string | undefined) => {
  vi.resetModules();
  if (origin === undefined) {
    vi.stubEnv("NEXT_PUBLIC_STREAM_ORIGIN", "");
  } else {
    vi.stubEnv("NEXT_PUBLIC_STREAM_ORIGIN", origin);
  }
  return import("@/lib/stream-origin");
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("stream origin split", () => {
  it("is a no-op when NEXT_PUBLIC_STREAM_ORIGIN is unset", async () => {
    const mod = await load(undefined);
    expect(mod.STREAM_ORIGIN).toBe("");
    expect(mod.toStreamOriginUrl("/api/scrape/play/abc/asset.m3u8")).toBe(
      "/api/scrape/play/abc/asset.m3u8",
    );
  });

  it("rewrites playback, live and direct paths (relative and same-origin absolute)", async () => {
    const mod = await load("https://stream.tvtvme.com/");
    expect(mod.STREAM_ORIGIN).toBe("https://stream.tvtvme.com");
    expect(mod.toStreamOriginUrl("/api/scrape/play/t/asset.m3u8?x=1")).toBe(
      "https://stream.tvtvme.com/api/scrape/play/t/asset.m3u8?x=1",
    );
    expect(mod.toStreamOriginUrl("/api/live/play/t/segment.ts")).toBe(
      "https://stream.tvtvme.com/api/live/play/t/segment.ts",
    );
    expect(
      mod.toStreamOriginUrl("/api/direct/movie/550/streams/stream?fresh=1"),
    ).toBe(
      "https://stream.tvtvme.com/api/direct/movie/550/streams/stream?fresh=1",
    );
    const sameOrigin = `${window.location.origin}/api/direct/tv/1/streams?season=1&episode=2`;
    expect(mod.toStreamOriginUrl(sameOrigin)).toBe(
      "https://stream.tvtvme.com/api/direct/tv/1/streams?season=1&episode=2",
    );
  });

  it("leaves Cap-protected session, other APIs, pages and foreign URLs alone", async () => {
    const mod = await load("https://stream.tvtvme.com");
    for (const url of [
      "/api/direct/session",
      "/api/scrape",
      "/api/scrape/subtitles?x=1",
      "/api/auth/session",
      "/movies/550",
      "//evil.example/api/scrape/play/x",
      "https://calluspirates.example/api/media?u=1",
    ]) {
      expect(mod.toStreamOriginUrl(url)).toBe(url);
    }
    expect(mod.isStreamOriginUrl("https://stream.tvtvme.com/api/x")).toBe(true);
    expect(mod.isStreamOriginUrl("https://tvtvme.com/api/x")).toBe(false);
  });

  it("ignores a malformed origin", async () => {
    const mod = await load("not a url");
    expect(mod.STREAM_ORIGIN).toBe("");
  });
});
