import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { clearContentIdentityCacheForTests } from "@/lib/server/resolve-content-identity";
import {
  resolveTmdbTvRecommendationsId,
  resolveWatchlistTvTmdbId,
} from "@/lib/server/resolve-watchlist-tv-tmdb-id";

const fribbMapping = vi.hoisted(() => new Map<number, { tv?: number }>());
const getTmdbIdFromFribb = vi.hoisted(() =>
  vi.fn(async (anilistId: number) => {
    const entry = fribbMapping.get(anilistId);
    if (!entry?.tv) {
      return null;
    }
    return { id: entry.tv, type: "tv" as const };
  }),
);

vi.mock("@/tmdb/api", () => ({
  tmdb: {
    tv: {
      detail: vi.fn(async ({ id }: { id: string }) => {
        if (id === "1399") return { id: 1399, name: "Game of Thrones" };
        throw new Error("not found");
      }),
    },
  },
}));

vi.mock("@/lib/fribb-mapping", () => ({
  getFribbMapping: vi.fn(async () => {
    const mapping: Record<number, { tv?: number }> = {};
    for (const [anilistId, entry] of fribbMapping.entries()) {
      mapping[anilistId] = entry;
    }
    return mapping;
  }),
  getTmdbIdFromFribb,
}));

describe("resolveWatchlistTvTmdbId", () => {
  beforeEach(() => {
    fribbMapping.clear();
    getTmdbIdFromFribb.mockClear();
    clearContentIdentityCacheForTests();
  });

  it("returns the same id for normal TMDB tv watchlist entries", async () => {
    await expect(resolveWatchlistTvTmdbId(1399)).resolves.toBe(1399);
    expect(getTmdbIdFromFribb).not.toHaveBeenCalled();
  });

  it("maps AniList-backed ids to their Fribb TMDB tv id", async () => {
    fribbMapping.set(126242, { tv: 98765 });

    await expect(resolveWatchlistTvTmdbId(126242)).resolves.toBe(98765);
    expect(getTmdbIdFromFribb).toHaveBeenCalledWith(126242);
  });

  it("returns null for AniList ids without a TMDB tv mapping", async () => {
    fribbMapping.set(126242, {});

    await expect(resolveWatchlistTvTmdbId(126242)).resolves.toBeNull();
  });
});

describe("resolveTmdbTvRecommendationsId", () => {
  beforeEach(() => {
    fribbMapping.clear();
    getTmdbIdFromFribb.mockClear();
    clearContentIdentityCacheForTests();
  });

  it("keeps TMDB ids for non-anime catalog entries", async () => {
    await expect(
      resolveTmdbTvRecommendationsId({
        mediaType: "tv",
        contentId: 1399,
        contentCatalog: "tmdb",
        anilistId: null,
        tmdbId: 1399,
      }),
    ).resolves.toBe(1399);
    expect(getTmdbIdFromFribb).not.toHaveBeenCalled();
  });

  it("maps anime catalog entries through Fribb", async () => {
    fribbMapping.set(126242, { tv: 98765 });

    await expect(
      resolveTmdbTvRecommendationsId({
        mediaType: "tv",
        contentId: 126242,
        contentCatalog: "anime",
        anilistId: 126242,
        tmdbId: null,
      }),
    ).resolves.toBe(98765);
  });

  it("returns null for anime catalog entries without TMDB mapping", async () => {
    fribbMapping.set(126242, {});

    await expect(
      resolveTmdbTvRecommendationsId({
        mediaType: "tv",
        contentId: 126242,
        contentCatalog: "anime",
        anilistId: 126242,
        tmdbId: null,
      }),
    ).resolves.toBeNull();
  });
});
