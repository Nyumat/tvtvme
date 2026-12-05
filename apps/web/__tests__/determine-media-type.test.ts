import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/constants", () => ({
  movieDb: { personCombinedCredits: vi.fn() },
  TMDB_API_KEY: "test-key",
  TMDB_BASE_URL: "https://api.themoviedb.org/3",
}));
vi.mock("@/lib/utils", () => ({
  logger: { error: vi.fn(), warn: vi.fn() },
}));

import { determineMediaType } from "@/lib/server/actions";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("TMDB_API_KEY", "test-key");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("determineMediaType", () => {
  it("returns movie for TMDB movie JSON without success", async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({ id: 550, title: "Fight Club" }),
    );
    await expect(determineMediaType(550)).resolves.toBe("movie");
  });

  it("returns tv for TMDB tv JSON without success", async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json({ success: false }, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ id: 1396, name: "Breaking Bad" }));
    await expect(determineMediaType(1396)).resolves.toBe("tv");
  });

  it("returns unknown when both payloads are { success: false }", async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json({ success: false }))
      .mockResolvedValueOnce(Response.json({ success: false }));
    await expect(determineMediaType(1)).resolves.toBe("unknown");
  });

  it("returns unknown for empty objects", async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json({}));
    await expect(determineMediaType(1)).resolves.toBe("unknown");
  });
});
