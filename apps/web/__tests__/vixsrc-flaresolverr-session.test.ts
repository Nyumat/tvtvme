import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/scrape/fetch", () => ({
  scrapeFetchText: vi.fn(),
}));

vi.mock("@/lib/scrape/flaresolverr", () => ({
  flareSolverrAcquireSession: vi.fn(),
  flareSolverrGetResult: vi.fn(),
  flareSolverrInvalidateSession: vi.fn(),
}));

import { scrapeFetchText } from "@/lib/scrape/fetch";
import {
  flareSolverrAcquireSession,
  flareSolverrGetResult,
  flareSolverrInvalidateSession,
  type FlareSolverrGetResult,
} from "@/lib/scrape/flaresolverr";
import { scrapeVixsrc } from "@/lib/scrape/providers/vixsrc";

const POOLED_SESSION = "sess-pooled";
const API_URL = "https://vixsrc.to/api/movie/550";
const EMBED_URL = "https://vixsrc.to/embed/170060";
const PAGE_URL = "https://vixsrc.to/movie/550";

const embedHtml = `
  window.video = { id: '170060' };
  window.masterPlaylist = { 'token': 'abc123', 'expires': '1783278000' };
`;

describe("vixsrc pooled flaresolverr session", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(flareSolverrAcquireSession).mockResolvedValue(POOLED_SESSION);
    vi.mocked(flareSolverrInvalidateSession).mockResolvedValue(undefined);
    vi.mocked(scrapeFetchText).mockResolvedValue({
      status: 403,
      text: "<html>Just a moment</html>",
    });
    vi.mocked(flareSolverrGetResult).mockImplementation(
      async (url): Promise<FlareSolverrGetResult> => {
        if (url === API_URL) {
          return {
            ok: true,
            status: 200,
            body: JSON.stringify({ src: "/embed/170060" }),
          };
        }
        if (url === EMBED_URL) {
          return { ok: true, status: 200, body: embedHtml };
        }
        return { ok: false, reason: "request_failed" };
      },
    );
  });

  it("reuses one pooled session and does not call the next host after a playable URL", async () => {
    const result = await scrapeVixsrc({ mediaType: "movie", tmdbId: 550 });

    expect(result).toMatchObject({
      ok: true,
      providerId: "vixsrc",
      streamUrl:
        "https://vixsrc.to/playlist/170060?token=abc123&expires=1783278000&h=1",
    });

    const calls = vi.mocked(flareSolverrGetResult).mock.calls;
    expect(calls.map(([url]) => url)).toEqual([API_URL, EMBED_URL]);
    expect(calls.every(([, timeout]) => (timeout ?? 0) >= 20_000)).toBe(true);
    expect(calls.every(([, , session]) => session === POOLED_SESSION)).toBe(
      true,
    );
    expect(new Set(calls.map(([, , session]) => session))).toEqual(
      new Set([POOLED_SESSION]),
    );
    expect(calls.filter(([url]) => url === API_URL)).toHaveLength(1);
    expect(calls.filter(([url]) => url === EMBED_URL)).toHaveLength(1);
    expect(calls.some(([url]) => url === PAGE_URL)).toBe(false);
    expect(
      vi.mocked(scrapeFetchText).mock.calls.some(([url]) => url === PAGE_URL),
    ).toBe(false);
    expect(flareSolverrInvalidateSession).not.toHaveBeenCalled();
  });
});
