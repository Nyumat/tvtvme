export type WatchlistStatus =
  | "watching"
  | "plan_to_watch"
  | "on_hold"
  | "dropped"
  | "completed";

export interface WatchlistItem {
  id: string;
  userId: string;
  contentId: number;
  mediaType: "movie" | "tv";
  contentCatalog?: "tmdb" | "anime";
  anilistId?: number | null;
  tmdbId?: number | null;
  status: WatchlistStatus;
  lastWatchedSeason: number | null;
  lastWatchedEpisode: number | null;
  lastWatchedAt: Date | null;
  dismissedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
