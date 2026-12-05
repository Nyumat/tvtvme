import {
  readImdbIdForPreview,
  readYoutubeKeyForPreview,
} from "@/lib/catalog-card-presentation";
import {
  extractVideoRowsFromMediaVideos,
  selectPrimaryTrailerKey,
  type TrailerPickRow,
} from "@/lib/select-primary-trailer-video";

export type DetailHeroImdbStreamSource = {
  kind: "stream";
  imdbId?: string;
  tmdbId?: number;
  mediaType?: "movie" | "tv";
};

export const readDetailHeroImdbStreamSource = (
  item: unknown,
  mediaType: "movie" | "tv" | undefined,
): DetailHeroImdbStreamSource | undefined => {
  if (!item || typeof item !== "object" || !mediaType) {
    return undefined;
  }

  const record = item as { id?: unknown; isAniListFallback?: unknown };
  const numericId =
    typeof record.id === "number" &&
    Number.isInteger(record.id) &&
    record.id > 0
      ? record.id
      : undefined;
  const tmdbId =
    numericId && record.isAniListFallback !== true ? numericId : undefined;
  const imdbId = readImdbIdForPreview(item);

  if (imdbId) {
    return { kind: "stream", imdbId, tmdbId, mediaType };
  }
  if (tmdbId) {
    return { kind: "stream", tmdbId, mediaType };
  }

  return undefined;
};

export const extractDetailHeroTrailerVideos = (
  videos: unknown,
): TrailerPickRow[] => {
  return extractVideoRowsFromMediaVideos(videos).filter(
    (video) => (!video.site || video.site === "YouTube") && Boolean(video.key),
  );
};

export const resolveDetailHeroYoutubeTrailerKey = (
  item: unknown,
  trailerVideos: readonly TrailerPickRow[],
): string | undefined =>
  selectPrimaryTrailerKey(trailerVideos) ?? readYoutubeKeyForPreview(item);

/**
 * The arrow selection wins. The primary key is only the fallback before a row
 * is selected. Preferring the primary key leaves the arrows on a dead player.
 */
export const resolveHeroTrailerPlaybackKey = (
  selectedKey: string | undefined,
  primaryKey: string | undefined,
): string | undefined => selectedKey || primaryKey || undefined;

export const detailHeroCanOfferTrailer = (params: {
  youtubeKey: string | undefined;
  streamSource: DetailHeroImdbStreamSource | undefined;
  imdbStreamReady: boolean;
  imdbHasStream: boolean;
}): boolean => {
  if (params.youtubeKey) {
    return true;
  }
  if (!params.streamSource) {
    return false;
  }
  if (params.imdbStreamReady && !params.imdbHasStream) {
    return false;
  }
  return true;
};
