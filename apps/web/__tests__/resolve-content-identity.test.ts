import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  clearContentIdentityCacheForTests,
  resolveContentIdentity,
} from "@/lib/server/resolve-content-identity";

const fribbMapping = vi.hoisted(() => new Map<number, { tv?: number }>());
const anilistMedia = vi.hoisted(() => new Map<number, { id: number } | null>());

vi.mock("@/lib/fribb-mapping", () => ({
  getFribbMapping: vi.fn(async () => {
    const mapping: Record<number, { tv?: number }> = {};
    for (const [anilistId, entry] of fribbMapping.entries()) {
      mapping[anilistId] = entry;
    }
    return mapping;
  }),
  getTmdbIdFromFribb: vi.fn(async (anilistId: number) => {
    const entry = fribbMapping.get(anilistId);
    if (!entry?.tv) {
      return null;
    }
    return { id: entry.tv, type: "tv" as const };
  }),
}));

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

vi.mock("@/lib/anilist-tv-detail", () => ({
  getCachedAnilistTvMedia: vi.fn(
    async (id: number) => anilistMedia.get(id) ?? null,
  ),
}));

describe("resolveContentIdentity", () => {
  beforeEach(() => {
    fribbMapping.clear();
    anilistMedia.clear();
    clearContentIdentityCacheForTests();
  });

  it("treats stored anime catalog as AniList without TMDB probe", async () => {
    const identity = await resolveContentIdentity({
      mediaType: "tv",
      contentId: 126242,
      contentCatalog: "anime",
      anilistId: 126242,
      tmdbId: null,
    });

    expect(identity).toEqual({
      kind: "anime",
      anilistId: 126242,
      tmdbId: null,
    });
  });

  it("maps legacy AniList ids through Fribb when catalog is unset", async () => {
    fribbMapping.set(126242, { tv: 98765 });

    const identity = await resolveContentIdentity({
      mediaType: "tv",
      contentId: 126242,
      contentCatalog: null,
      anilistId: null,
      tmdbId: null,
    });

    expect(identity).toEqual({
      kind: "anime",
      anilistId: 126242,
      tmdbId: 98765,
    });
  });

  it("keeps plain TMDB tv ids when no anime signals exist", async () => {
    anilistMedia.set(1399, null);

    const identity = await resolveContentIdentity({
      mediaType: "tv",
      contentId: 1399,
      contentCatalog: "tmdb",
      anilistId: null,
      tmdbId: 1399,
    });

    expect(identity).toEqual({
      kind: "tv",
      tmdbId: 1399,
    });
  });
});
