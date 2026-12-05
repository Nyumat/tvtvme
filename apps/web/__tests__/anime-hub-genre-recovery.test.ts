import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/anilist-tmdb", () => ({}));
vi.mock("@/lib/server/anime-season-request", () => ({}));
vi.mock("@/lib/server/cached-catalog-calendar", () => ({}));
const persisted = vi.hoisted(() => new Map<string, unknown>());
vi.mock("next/cache", () => ({
  unstable_cache:
    (load: () => Promise<unknown>, keys: string[]) => async () => {
      const key = JSON.stringify(keys);
      if (persisted.has(key)) return persisted.get(key);
      const value = await load();
      persisted.set(key, value);
      return value;
    },
}));

import { fetchAnimeHubGenreRow } from "@/lib/server/anime-hub-data";
import { clearDevelopmentDataCache } from "@/lib/server/development-data-cache";

const fetchMock = vi.fn<typeof fetch>();
const media = { id: 16498 };
const response = (data: Record<string, { media: (typeof media)[] }>) =>
  new Response(JSON.stringify({ data }));
const batch = (first: (typeof media)[]) => ({
  genre0: { media: first },
  genre1: { media: [media] },
  genre2: { media: [media] },
  genre3: { media: [media] },
});

beforeEach(() => {
  clearDevelopmentDataCache();
  persisted.clear();
  vi.stubEnv("NODE_ENV", "development");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
});

afterEach(() => {
  clearDevelopmentDataCache();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("anime genre recovery", () => {
  it("retries HTTP-200 GraphQL errors without caching the failed raw response", async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ errors: [{ message: "Temporary failure" }] }),
        ),
      )
      .mockResolvedValueOnce(response(batch([media])));

    expect(await fetchAnimeHubGenreRow("series", "Action")).toEqual([media]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [, options] of fetchMock.mock.calls) {
      expect(options?.cache).toBe("no-store");
      expect(options).not.toHaveProperty("next.revalidate");
    }
  });

  it("recovers a missing genre independently and does not retain the partial batch", async () => {
    fetchMock
      .mockResolvedValueOnce(response(batch([])))
      .mockResolvedValueOnce(response({ row: { media: [media] } }))
      .mockResolvedValueOnce(response(batch([media])));

    expect(await fetchAnimeHubGenreRow("series", "Action")).toEqual([media]);
    const request = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body));
    expect(request.query).toContain("genre_in: $genre, format_not: MOVIE");
    expect(request.query).toContain("isAdult: false");
    expect(request.variables.genre).toEqual(["Action"]);

    expect(await fetchAnimeHubGenreRow("series", "Action")).toEqual([media]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await fetchAnimeHubGenreRow("series", "Comedy");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("keeps movie filters on independent recovery requests", async () => {
    fetchMock
      .mockResolvedValueOnce(response({ genre0: { media: [] } }))
      .mockResolvedValueOnce(response({ row: { media: [media] } }));

    expect(await fetchAnimeHubGenreRow("movie", "Action")).toEqual([media]);
    const request = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body));
    expect(request.query).toContain("genre_in: $genre, format: MOVIE");
    expect(request.query).toContain("isAdult: false");
    expect(request.variables.genre).toEqual(["Action"]);
  });

  it("does not fetch a hentai hub row", async () => {
    expect(await fetchAnimeHubGenreRow("movie", "Hentai")).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
