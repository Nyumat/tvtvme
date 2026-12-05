import { afterEach, describe, expect, it, vi } from "vitest";

import { probeStreamSegmentLiveness } from "@/lib/scrape/stream-segment-liveness";
import { scrapeFetch } from "@/lib/scrape/fetch";

vi.mock("@/lib/scrape/fetch", () => ({
  scrapeFetch: vi.fn(),
}));

afterEach(() => {
  vi.mocked(scrapeFetch).mockReset();
});

describe("probeStreamSegmentLiveness", () => {
  it("accepts a progressive file when the segment download returns bytes", async () => {
    vi.mocked(scrapeFetch).mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "video/mp4" },
      }),
    );

    expect(
      await probeStreamSegmentLiveness("https://cdn.example.com/movie.mp4"),
    ).toBe(true);
  });

  it("rejects empty segment bodies", async () => {
    vi.mocked(scrapeFetch).mockResolvedValue(
      new Response(new Uint8Array(), {
        status: 200,
        headers: { "content-type": "video/mp4" },
      }),
    );

    expect(
      await probeStreamSegmentLiveness("https://cdn.example.com/movie.mp4"),
    ).toBe(false);
  });
});
