import { match } from "ts-pattern";

export type ContentCatalog = "tmdb" | "anime";

export type StoredContentRef = {
  mediaType: "movie" | "tv";
  contentId: number;
  contentCatalog?: ContentCatalog | null;
  anilistId?: number | null;
  tmdbId?: number | null;
};

export type MovieContentIdentity = {
  kind: "movie";
  tmdbId: number;
};

export type TvContentIdentity = {
  kind: "tv";
  tmdbId: number;
};

export type AnimeContentIdentity = {
  kind: "anime";
  anilistId: number;
  tmdbId: number | null;
};

export type ContentIdentity =
  | MovieContentIdentity
  | TvContentIdentity
  | AnimeContentIdentity;

export const contentRefFromWatchlistItem = (item: {
  mediaType: "movie" | "tv";
  contentId: number;
  contentCatalog?: ContentCatalog | null;
  anilistId?: number | null;
  tmdbId?: number | null;
}): StoredContentRef => ({
  mediaType: item.mediaType,
  contentId: item.contentId,
  contentCatalog: item.contentCatalog ?? null,
  anilistId: item.anilistId ?? null,
  tmdbId: item.tmdbId ?? null,
});

export const contentRefFromPlaybackRow = (row: {
  mediaType: "movie" | "tv";
  contentId: number;
  contentCatalog?: ContentCatalog | null;
  anilistId?: number | null;
  tmdbId?: number | null;
}): StoredContentRef => contentRefFromWatchlistItem(row);

export const catalogFieldsForWrite = (args: {
  mediaType: "movie" | "tv";
  contentId: number;
  contentCatalog?: ContentCatalog | null;
  anilistId?: number | null;
  tmdbId?: number | null;
}): {
  contentCatalog: ContentCatalog;
  anilistId: number | null;
  tmdbId: number | null;
} => {
  if (args.mediaType === "movie") {
    return {
      contentCatalog: "tmdb",
      anilistId: null,
      tmdbId: args.contentId,
    };
  }

  if (args.contentCatalog === "anime" || args.anilistId) {
    const anilistId = args.anilistId ?? args.contentId;
    return {
      contentCatalog: "anime",
      anilistId,
      tmdbId: args.tmdbId ?? null,
    };
  }

  if (args.contentCatalog === "tmdb") {
    return {
      contentCatalog: "tmdb",
      anilistId: null,
      tmdbId: args.tmdbId ?? args.contentId,
    };
  }

  return {
    contentCatalog: "tmdb",
    anilistId: null,
    tmdbId: args.tmdbId ?? args.contentId,
  };
};

export const resolveTmdbTvIdFromIdentity = (
  identity: ContentIdentity,
): number | null =>
  match(identity)
    .with({ kind: "movie" }, () => null)
    .with({ kind: "tv" }, { kind: "anime" }, (entry) => entry.tmdbId)
    .exhaustive();
