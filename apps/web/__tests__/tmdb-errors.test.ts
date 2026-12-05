import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "@/tmdb/api";
import { isTmdbNotFoundError, TmdbHttpError } from "@/lib/tmdb-errors";

describe("isTmdbNotFoundError", () => {
  test("detects TmdbHttpError instances", () => {
    expect(isTmdbNotFoundError(new TmdbHttpError(404, "not found"))).toBe(true);
    expect(isTmdbNotFoundError(new TmdbHttpError(500, "server error"))).toBe(
      false,
    );
  });

  test("detects moviedb-promise axios errors with top-level status", () => {
    expect(
      isTmdbNotFoundError({
        isAxiosError: true,
        status: 404,
        message: "Request failed with status code 404",
      }),
    ).toBe(true);
  });

  test("detects axios errors with nested response status", () => {
    expect(
      isTmdbNotFoundError({
        response: { status: 404 },
      }),
    ).toBe(true);
  });

  test("returns false for other status codes", () => {
    expect(
      isTmdbNotFoundError({
        status: 500,
      }),
    ).toBe(false);
  });

  test("returns false for non-error values", () => {
    expect(isTmdbNotFoundError(null)).toBe(false);
    expect(isTmdbNotFoundError("not found")).toBe(false);
  });
});

describe("TMDB transport failures", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  test.each([401, 404])(
    "throws typed HTTP %i errors even with an invalid body",
    async (status) => {
      const fetchMock = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(new Response("not JSON", { status }));
      await expect(
        api.fetcher({ endpoint: "movie/999999" }),
      ).rejects.toMatchObject({ name: "TmdbHttpError", status });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  test("preserves bounded HTTP retries and rejects exhausted outages", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response("{}", { status: 503 }));
    const rejection = expect(
      api.fetcher({ endpoint: "movie/popular" }),
    ).rejects.toMatchObject({ status: 503 });
    await vi.runAllTimersAsync();
    await rejection;
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ cache: "no-store" });
  });

  test("recovers from rate limiting with a fresh HTTP retry", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response("{}", { status: 429, headers: { "retry-after": "1" } }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ results: [{ id: 42 }] })),
      );
    const result = api.fetcher({ endpoint: "movie/popular" });
    await vi.runAllTimersAsync();
    await expect(result).resolves.toEqual({ results: [{ id: 42 }] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ cache: "no-store" });
  });

  test("bypasses a cached malformed HTTP 200 list and recovers", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ results: null })))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ results: [{ id: 1 }] })),
      );
    await expect(
      api.fetcher({ endpoint: "discover/movie" }),
    ).resolves.toMatchObject({ results: [{ id: 1 }] });
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ cache: "no-store" });
  });

  test("allows legitimate empty lists", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ results: [] })),
    );
    await expect(api.fetcher({ endpoint: "search/multi" })).resolves.toEqual({
      results: [],
    });
  });
});
