import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  readBundledJson: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/route-cache-life", () => ({
  applyHubDayCacheLife: () => {
    /* empty */
  },
}));
vi.mock("@/lib/anime/bundled-mapping-files", () => ({
  SEASON_INDEX_FILE: "season-index.json",
  TMDB_ANILIST_LOOKUP_FILE: "tmdb-anilist-lookup.json",
  readBundledJson: state.readBundledJson,
}));

const seasonIndex = {
  version: 1 as const,
  generatedAt: "2026-11-11",
  entries: {},
};

const lookup = {
  version: 1 as const,
  generatedAt: "2026-11-11",
  tv: { "tv:11:s1": 7 },
  movie: { "12": 8 },
};

describe("bundled index retention", () => {
  beforeEach(() => {
    state.readBundledJson.mockReset();
    vi.resetModules();
  });

  it("reuses one season index across callers", async () => {
    state.readBundledJson.mockResolvedValue(seasonIndex);
    const { getSeasonIndex } = await import("@/lib/anime/season-index");

    const first = await getSeasonIndex();
    const second = await getSeasonIndex();

    expect(second).toBe(first);
    expect(first).toEqual(seasonIndex);
    expect(state.readBundledJson).toHaveBeenCalledTimes(1);
  });

  it("shares one in-flight season index load", async () => {
    let release: (value: unknown) => void = () => {
      /* empty */
    };
    state.readBundledJson.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const { getSeasonIndex } = await import("@/lib/anime/season-index");

    const first = getSeasonIndex();
    const second = getSeasonIndex();
    release(seasonIndex);

    const [left, right] = await Promise.all([first, second]);
    expect(left).toBe(right);
    expect(state.readBundledJson).toHaveBeenCalledTimes(1);
  });

  it("retries the season index after a failed load", async () => {
    state.readBundledJson.mockRejectedValueOnce(new Error("missing index"));
    const { getSeasonIndex } = await import("@/lib/anime/season-index");

    await expect(getSeasonIndex()).rejects.toThrow(/missing index/);

    state.readBundledJson.mockResolvedValue(seasonIndex);
    const loaded = await getSeasonIndex();
    expect(await getSeasonIndex()).toBe(loaded);
    expect(state.readBundledJson).toHaveBeenCalledTimes(2);
  });

  it("reuses one TMDB lookup across callers", async () => {
    state.readBundledJson.mockResolvedValue(lookup);
    const { getTmdbAnilistLookup } = await import(
      "@/lib/anime/tmdb-anilist-lookup-server"
    );

    const first = await getTmdbAnilistLookup();
    const second = await getTmdbAnilistLookup();

    expect(second).toBe(first);
    expect(first).toEqual(lookup);
    expect(state.readBundledJson).toHaveBeenCalledTimes(1);
  });

  it("keeps a version-mismatched TMDB lookup as one empty result", async () => {
    state.readBundledJson.mockResolvedValue({ ...lookup, version: 0 });
    const { getTmdbAnilistLookup } = await import(
      "@/lib/anime/tmdb-anilist-lookup-server"
    );

    expect(await getTmdbAnilistLookup()).toBeNull();
    expect(await getTmdbAnilistLookup()).toBeNull();
    expect(state.readBundledJson).toHaveBeenCalledTimes(1);
  });

  it("retries the TMDB lookup after a failed load", async () => {
    state.readBundledJson.mockRejectedValueOnce(new Error("missing lookup"));
    const { getTmdbAnilistLookup } = await import(
      "@/lib/anime/tmdb-anilist-lookup-server"
    );

    await expect(getTmdbAnilistLookup()).rejects.toThrow(/missing lookup/);

    state.readBundledJson.mockResolvedValue(lookup);
    const loaded = await getTmdbAnilistLookup();
    expect(await getTmdbAnilistLookup()).toBe(loaded);
    expect(state.readBundledJson).toHaveBeenCalledTimes(2);
  });
});
