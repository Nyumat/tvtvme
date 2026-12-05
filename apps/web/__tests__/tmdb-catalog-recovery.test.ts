import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { movieDb, logger, cachedValues, cacheKeys } = vi.hoisted(() => ({
  cachedValues: new Map<string, unknown>(),
  cacheKeys: [] as string[],
  movieDb: { personCombinedCredits: vi.fn() },
  logger: { error: vi.fn(), warn: vi.fn() },
}));
vi.mock("@/lib/constants", () => ({
  movieDb,
  TMDB_API_KEY: "test-key",
  TMDB_BASE_URL: "https://api.themoviedb.org/3",
}));
vi.mock("@/lib/utils", () => ({ logger }));
vi.mock("next/cache", () => ({
  unstable_cache:
    (load: () => Promise<unknown>, keys: string[]) => async () => {
      const key = keys.join(":");
      cacheKeys.push(key);
      if (cachedValues.has(key)) return cachedValues.get(key);
      const value = await load();
      cachedValues.set(key, value);
      return value;
    },
}));

import {
  fetchMoviesByCompany,
  fetchMoviesByPerson,
  fetchPersonFilmography,
  fetchTMDBData,
  getCategories,
  getPaginatedContentByCategory,
} from "@/lib/server/actions";

const fetchMock = vi.fn<typeof fetch>();
const emptyPage = { page: 1, results: [], total_pages: 0, total_results: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  cachedValues.clear();
  cacheKeys.length = 0;
  vi.stubEnv("TMDB_API_KEY", "test-key");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("TMDB catalog failure recovery", () => {
  it("rejects transport failures and lets the next request recover", async () => {
    const failure = new TypeError("fetch failed");
    fetchMock
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce(
        Response.json({ ...emptyPage, results: [{ id: 550 }] }),
      );
    await expect(fetchTMDBData("/discover/movie")).rejects.toBe(failure);
    await expect(fetchTMDBData("/discover/movie")).resolves.toMatchObject({
      results: [{ id: 550 }],
    });
    await fetchTMDBData("/discover/movie");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      fetchMock.mock.calls.every(([, init]) => init?.cache === "no-store"),
    ).toBe(true);
    expect(
      cacheKeys.every(
        (key) => !key.includes("api_key") && !key.includes("test-key"),
      ),
    ).toBe(true);
  });

  it.each([
    {},
    { results: null },
    { results: "unavailable" },
    { success: false },
  ])("rejects unusable HTTP 200 list payloads: %j", async (payload) => {
    fetchMock.mockResolvedValueOnce(Response.json(payload));
    await expect(fetchTMDBData("/discover/movie")).rejects.toThrow();
  });

  it("preserves legitimate empty results and detail responses without lists", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(emptyPage));
    await expect(fetchTMDBData("/discover/movie")).resolves.toEqual(emptyPage);
    fetchMock.mockResolvedValueOnce(
      Response.json({ id: 550, title: "Fight Club" }),
    );
    await expect(fetchTMDBData("/movie/550")).resolves.toMatchObject({
      id: 550,
    });
  });

  it("retains the existing cache bypass for large detail responses", async () => {
    fetchMock.mockImplementation(async () => Response.json({ id: 550 }));
    await fetchTMDBData("/movie/550");
    await fetchTMDBData("/movie/550");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(cacheKeys).toHaveLength(0);
  });

  it("does not turn missing genre data into an empty category list", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({}));
    await expect(getCategories("movie")).rejects.toThrow();
    expect(cachedValues.size).toBe(0);
    fetchMock.mockResolvedValueOnce(
      Response.json({ genres: [{ id: 28, name: "Action" }] }),
    );
    await expect(getCategories("movie")).resolves.toEqual([
      { id: 28, name: "Action" },
    ]);
  });

  it.each([
    () => fetchMoviesByCompany(41077),
    () => fetchMoviesByPerson(525),
    () => getPaginatedContentByCategory("popular", "movie"),
  ])(
    "keeps list-loader failures distinct from a successful empty page",
    async (load) => {
      const failure = new TypeError("fetch failed");
      fetchMock.mockRejectedValueOnce(failure);
      await expect(load()).rejects.toBe(failure);
    },
  );

  it("rejects missing director credits but accepts genuine empty credits", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({}));
    await expect(fetchMoviesByPerson(525)).rejects.toThrow("credits");
    expect(cachedValues.size).toBe(0);
    fetchMock.mockResolvedValueOnce(Response.json({ crew: [] }));
    await expect(fetchMoviesByPerson(525)).resolves.toMatchObject({
      results: [],
    });
  });

  it("does not cache an outage or malformed credits as an empty filmography", async () => {
    const failure = new Error("upstream unavailable");
    movieDb.personCombinedCredits
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ cast: [], crew: [] });
    await expect(fetchPersonFilmography(123)).rejects.toBe(failure);
    await expect(fetchPersonFilmography(123)).rejects.toThrow("credits");
    await expect(fetchPersonFilmography(123)).resolves.toMatchObject({
      results: [],
    });
  });
});
