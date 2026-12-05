import { mkdir, rename, writeFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateHubSnapshots } from "../scripts/generate-hub-snapshots.mjs";

const fsMocks = vi.hoisted(() => ({
  mkdir: vi.fn().mockResolvedValue(undefined),
  rename: vi.fn().mockResolvedValue(undefined),
  writeFile: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("node:fs/promises", () => ({
  ...fsMocks,
  default: fsMocks,
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("TMDB_API_KEY", "test-key");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function mockTmdb() {
  const fetchMock = vi.fn(async (url: string) => {
    if (url.includes("append_to_response")) {
      return Response.json({ id: 1, title: "Current movie", images: {} });
    }
    const popular = url.includes("vote_count.desc");
    const tv = url.includes("/discover/tv");
    return Response.json({
      results: [
        {
          id: popular ? 2 : 1,
          media_type: tv ? "tv" : "movie",
          title: "Current movie",
          name: "Current series",
        },
      ],
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("hub snapshot refresh", () => {
  it("writes validated fresh data via a temporary file", async () => {
    const fetchMock = mockTmdb();
    await generateHubSnapshots();
    expect(mkdir).toHaveBeenCalledOnce();
    const [file, contents] = vi.mocked(writeFile).mock.calls[0]!;
    expect(String(file)).toMatch(/home\.json\.tmp$/);
    const snapshot = JSON.parse(String(contents));
    expect(snapshot.top10[0].title).toBe("Current movie");
    expect(snapshot.staticMovieIds).toEqual([1, 2]);
    expect(snapshot.generatedAt).toBeTruthy();
    expect(rename).toHaveBeenCalledWith(file, expect.any(URL));
    expect(
      fetchMock.mock.calls.every((call) =>
        call[0].startsWith("https://api.themoviedb.org/3/"),
      ),
    ).toBe(true);
  });

  it("leaves previous files untouched on an outage", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(null, { status: 503 })),
    );
    await expect(generateHubSnapshots()).rejects.toThrow("503");
    expect(writeFile).not.toHaveBeenCalled();
    expect(rename).not.toHaveBeenCalled();
  });

  it("rejects an empty catalog instead of overwriting useful snapshots", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ results: [] })),
    );
    await expect(generateHubSnapshots()).rejects.toThrow("empty or invalid");
    expect(writeFile).not.toHaveBeenCalled();
  });

  it("requires credentials before making requests", async () => {
    vi.stubEnv("TMDB_API_KEY", "");
    const fetchMock = mockTmdb();
    await expect(generateHubSnapshots()).rejects.toThrow("TMDB_API_KEY");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
  });
});
