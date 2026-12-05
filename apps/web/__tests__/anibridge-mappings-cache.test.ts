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
  ANIBRIDGE_BUNDLED_FILE: "mappings.min.json",
  readBundledJson: state.readBundledJson,
}));

const mappings = {
  "tmdb_show:11:s1": { "1": { anilist: "7" } },
};

const loadGetters = async () => {
  vi.resetModules();
  return import("@/lib/anime/anibridge-mappings");
};

describe("AniBridge mapping retention", () => {
  beforeEach(() => {
    state.readBundledJson.mockReset();
    vi.unstubAllGlobals();
  });

  it("reuses one mapping across callers", async () => {
    state.readBundledJson.mockResolvedValue(mappings);
    const { getAniBridgeMappings } = await loadGetters();

    const first = await getAniBridgeMappings();
    const second = await getAniBridgeMappings();

    expect(second).toBe(first);
    expect(first).toEqual(mappings);
    expect(state.readBundledJson).toHaveBeenCalledTimes(1);
  });

  it("shares one in-flight mapping load", async () => {
    let release: (value: unknown) => void = () => {
      /* empty */
    };
    state.readBundledJson.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const { getAniBridgeMappings } = await loadGetters();

    const first = getAniBridgeMappings();
    const second = getAniBridgeMappings();
    release(mappings);

    const [left, right] = await Promise.all([first, second]);
    expect(left).toBe(right);
    expect(state.readBundledJson).toHaveBeenCalledTimes(1);
  });

  it("retries the mapping after a failed load", async () => {
    state.readBundledJson.mockResolvedValueOnce(null);
    const fetchMock = vi.fn(async () => ({ ok: false, status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    const { getAniBridgeMappings } = await loadGetters();

    await expect(getAniBridgeMappings()).rejects.toThrow(/503/);

    state.readBundledJson.mockResolvedValue(mappings);
    const loaded = await getAniBridgeMappings();
    const again = await getAniBridgeMappings();

    expect(again).toBe(loaded);
    expect(loaded).toEqual(mappings);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(state.readBundledJson).toHaveBeenCalledTimes(2);
  });
});
