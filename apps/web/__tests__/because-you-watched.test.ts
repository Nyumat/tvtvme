import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { WatchlistItem } from "@/lib/domain/watchlist";
import type { MovieWithMediaType, TvShowWithMediaType } from "@/tmdb/models";
import { buildPersonalizedHomeResponse } from "@/lib/server/home-personalized";
import { resolveTmdbTvRecommendationsId } from "@/lib/server/resolve-watchlist-tv-tmdb-id";
import { tmdb } from "@/tmdb/api";

const movieDetails = vi.hoisted(
  () =>
    new Map<
      number,
      {
        title: string;
        backdrop_path: string | null;
        poster_path: string | null;
        vote_average: number;
        release_date: string;
      }
    >(),
);

const recommendationResults = vi.hoisted(
  () => new Map<number, MovieWithMediaType[]>(),
);

vi.mock("@/lib/media-detail-cache", () => ({
  getCachedMovieDetail: vi.fn((id: string) =>
    Promise.resolve(movieDetails.get(Number(id)) ?? null),
  ),
  getCachedTvShowDetail: vi.fn(),
}));

const tvRecommendations = vi.hoisted(
  () => new Map<number, TvShowWithMediaType[]>(),
);

const fetchTvDetail = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/enrich-catalog-backdrops", () => ({
  enrichLocalizedCatalogBackdrops: vi.fn(async (items: unknown[]) => items),
}));

vi.mock("@/lib/server/enrich-recently-watched-server", () => ({
  createTvDetailFetcher: vi.fn(() => fetchTvDetail),
  createServerRecentlyWatchedEnrichmentFetchers: vi.fn(() => ({
    fetchMovie: (contentId: number) =>
      Promise.resolve(movieDetails.get(contentId) ?? null),
    fetchTv: vi.fn(),
    isAnimeTvDetail: vi.fn(() => false),
  })),
}));

vi.mock("@/lib/server/resolve-watchlist-tv-tmdb-id", () => ({
  resolveWatchlistTvTmdbId: vi.fn(),
  resolveTmdbTvRecommendationsId: vi.fn(async (ref) =>
    ref.contentCatalog === "anime" ? null : ref.contentId,
  ),
}));

vi.mock("@/lib/server/playback-progress", () => ({
  listUserPlaybackProgress: vi.fn(() => Promise.resolve([])),
}));

vi.mock("@/lib/server/episode-check-cache", () => ({
  makeEpisodeCheckCacheKey: vi.fn(() => "episode-check"),
  resolveEpisodeCheckForShow: vi.fn(() => Promise.resolve(null)),
}));

vi.mock("@/tmdb/api", () => ({
  tmdb: {
    movie: {
      recommendations: vi.fn(({ id }: { id: string }) =>
        Promise.resolve({
          results: recommendationResults.get(Number(id)) ?? [],
        }),
      ),
    },
    tv: {
      recommendations: vi.fn(({ id }: { id: string }) =>
        Promise.resolve({
          results: tvRecommendations.get(Number(id)) ?? [],
        }),
      ),
    },
  },
}));

const movie = (id: number, title: string): MovieWithMediaType => ({
  id,
  title,
  poster_path: `/${id}.jpg`,
  adult: false,
  overview: "",
  release_date: "2026-01-01",
  genre_ids: [],
  original_title: title,
  original_language: "en",
  backdrop_path: `/${id}-backdrop.jpg`,
  popularity: 1,
  vote_count: 1,
  video: false,
  vote_average: 7,
  media_type: "movie",
});

const watchlistItem = (
  contentId: number,
  lastWatchedAt: string,
  mediaType: WatchlistItem["mediaType"] = "movie",
): WatchlistItem => ({
  id: `watchlist-${contentId}`,
  userId: "user-1",
  contentId,
  mediaType,
  status: "watching",
  lastWatchedSeason: mediaType === "tv" ? 1 : null,
  lastWatchedEpisode: mediaType === "tv" ? 1 : null,
  lastWatchedAt: new Date(lastWatchedAt),
  dismissedAt: null,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date(lastWatchedAt),
});

const tvShow = (id: number, name: string): TvShowWithMediaType => ({
  id,
  name,
  poster_path: `/${id}.jpg`,
  overview: "",
  first_air_date: "2026-01-01",
  genre_ids: [],
  original_name: name,
  original_language: "ja",
  backdrop_path: `/${id}-backdrop.jpg`,
  popularity: 1,
  vote_count: 1,
  vote_average: 7,
  origin_country: ["JP"],
  media_type: "tv",
});

describe("because you watched personalization", () => {
  beforeEach(() => {
    fetchTvDetail.mockReset();
    tvRecommendations.clear();
    vi.mocked(resolveTmdbTvRecommendationsId).mockImplementation(async (ref) =>
      ref.contentCatalog === "anime" ? null : ref.contentId,
    );
  });

  it("keeps selectable recommendation seeds for continue-watching titles", async () => {
    movieDetails.set(1, {
      title: "Overflow",
      backdrop_path: "/overflow-backdrop.jpg",
      poster_path: "/overflow.jpg",
      vote_average: 7.4,
      release_date: "2020-01-01",
    });
    movieDetails.set(2, {
      title: "Avatar",
      backdrop_path: "/avatar-backdrop.jpg",
      poster_path: "/avatar.jpg",
      vote_average: 7.6,
      release_date: "2009-01-01",
    });
    movieDetails.set(3, {
      title: "The Runner",
      backdrop_path: "/runner-backdrop.jpg",
      poster_path: "/runner.jpg",
      vote_average: 6.7,
      release_date: "2026-01-01",
    });

    recommendationResults.set(1, [movie(101, "Overflow Recommendation")]);
    recommendationResults.set(2, [movie(102, "Avatar Recommendation")]);
    recommendationResults.set(3, [movie(103, "Runner Recommendation")]);

    const payload = await buildPersonalizedHomeResponse([
      watchlistItem(2, "2026-09-10T12:00:00.000Z"),
      watchlistItem(3, "2026-09-11T12:00:00.000Z"),
      watchlistItem(1, "2026-09-12T12:00:00.000Z"),
    ]);

    const becauseYouWatched = payload.becauseYouWatched;
    expect(becauseYouWatched?.seedTitle).toBe("Overflow");
    expect(becauseYouWatched?.mediaType).toBe("movie");
    if (becauseYouWatched?.mediaType !== "movie") {
      throw new Error("Expected movie recommendations");
    }
    expect(becauseYouWatched.items[0]?.title).toBe("Overflow Recommendation");
    expect(becauseYouWatched.seeds.map((seed) => seed.seedTitle)).toEqual([
      "Overflow",
      "The Runner",
      "Avatar",
    ]);
    expect(tmdb.movie.recommendations).toHaveBeenCalledTimes(3);
  });

  it("skips TMDB tv recommendations for anime stubs without Fribb mapping", async () => {
    vi.mocked(resolveTmdbTvRecommendationsId).mockResolvedValue(null);
    fetchTvDetail.mockResolvedValue({
      detail: { name: "Jimihen!!" },
      catalog: "anime",
      sourceAnilistId: 126242,
    });

    const payload = await buildPersonalizedHomeResponse([
      watchlistItem(126242, "2026-09-12T12:00:00.000Z", "tv"),
    ]);

    expect(payload.becauseYouWatched).toBeNull();
    expect(tmdb.tv.recommendations).not.toHaveBeenCalled();
  });

  it("uses mapped TMDB ids for anime tv recommendation seeds", async () => {
    vi.mocked(resolveTmdbTvRecommendationsId).mockResolvedValue(98765);
    fetchTvDetail.mockResolvedValue({
      detail: { name: "Mapped Anime" },
      catalog: "anime",
      sourceAnilistId: 126242,
    });
    tvRecommendations.set(98765, [tvShow(501, "Mapped Anime Recommendation")]);

    const payload = await buildPersonalizedHomeResponse([
      watchlistItem(126242, "2026-09-12T12:00:00.000Z", "tv"),
    ]);

    expect(tmdb.tv.recommendations).toHaveBeenCalledWith({
      id: "98765",
      page: "1",
    });
    expect(payload.becauseYouWatched?.seedTitle).toBe("Mapped Anime");
    if (payload.becauseYouWatched?.mediaType !== "tv") {
      throw new Error("Expected tv recommendations");
    }
    expect(payload.becauseYouWatched.items[0]?.name).toBe(
      "Mapped Anime Recommendation",
    );
  });
});
