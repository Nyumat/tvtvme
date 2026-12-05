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
  FRIBB_BUNDLED_FILE: "anime-list-mini.json",
  readBundledJson: state.readBundledJson,
}));

const row = {
  anilist_id: 7,
  themoviedb_id: { tv: 11, movie: 12 },
  season: { tmdb: 2 },
};

const loadGetters = async () => {
  vi.resetModules();
  return import("@/lib/fribb-mapping");
};

describe("Fribb list retention", () => {
  beforeEach(() => {
    state.readBundledJson.mockReset();
    vi.unstubAllGlobals();
  });

  it("reuses one anime list across callers", async () => {
    state.readBundledJson.mockResolvedValue([row]);
    const { getFribbAnimeList } = await loadGetters();

    const first = await getFribbAnimeList();
    const second = await getFribbAnimeList();

    expect(second).toBe(first);
    expect(first).toEqual([row]);
    expect(state.readBundledJson).toHaveBeenCalledTimes(1);
  });

  it("shares one in-flight anime list load", async () => {
    let release: (value: unknown) => void = () => {
      /* empty */
    };
    state.readBundledJson.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const { getFribbAnimeList } = await loadGetters();

    const first = getFribbAnimeList();
    const second = getFribbAnimeList();
    release([row]);

    const [left, right] = await Promise.all([first, second]);
    expect(left).toBe(right);
    expect(state.readBundledJson).toHaveBeenCalledTimes(1);
  });

  it("retries the anime list after a failed load", async () => {
    state.readBundledJson.mockResolvedValueOnce(null);
    const fetchMock = vi.fn(async () => ({ ok: false, status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    const { getFribbAnimeList } = await loadGetters();

    await expect(getFribbAnimeList()).rejects.toThrow(/503/);

    state.readBundledJson.mockResolvedValue([row]);
    const loaded = await getFribbAnimeList();
    const again = await getFribbAnimeList();

    expect(again).toBe(loaded);
    expect(loaded).toEqual([row]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(state.readBundledJson).toHaveBeenCalledTimes(2);
  });

  it("reuses one raw list and one TMDB mapping", async () => {
    state.readBundledJson.mockResolvedValue([row]);
    const { getFribbMapping, getFribbRawList } = await loadGetters();

    const raw = await getFribbRawList();
    expect(await getFribbRawList()).toBe(raw);

    const mapping = await getFribbMapping();
    expect(await getFribbMapping()).toBe(mapping);
    expect(mapping[7]).toEqual({ tv: 11, movie: 12, season: 2 });
    expect(state.readBundledJson).toHaveBeenCalledTimes(2);
  });
});
