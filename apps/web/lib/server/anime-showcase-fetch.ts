import "server-only";

import { slimMediaItemsForRsc } from "@/lib/cards/catalog-dto";
import { animeShowcaseRowId } from "@/lib/anime-showcase";
import type { MediaItem } from "@/lib/domain/typings";
import {
  ANIME_HUB_GENRES,
  enrichAnimeHubStandardRowFast,
  fetchAnimeHubGenreRow,
  getAnimeHubLinks,
  type AnimeHubGenreFormat,
} from "@/lib/server/anime-hub-data";
import {
  ANIME_HUB_ROW_GENRE,
  pickHubCarouselItems,
} from "@/lib/server/anime-hub-layout";

type AnimeShowcaseItem = MediaItem & {
  sourceAnilistId?: number;
  href?: string;
  isAniListFallback?: boolean;
};

const slimAnimeShowcaseItems = (items: MediaItem[]): MediaItem[] => {
  const slimmed = slimMediaItemsForRsc(items);
  return slimmed.map((item, index) => {
    const original = items[index] as AnimeShowcaseItem | undefined;
    return {
      ...item,
      ...(typeof original?.sourceAnilistId === "number"
        ? { sourceAnilistId: original.sourceAnilistId }
        : {}),
      ...(typeof original?.href === "string" ? { href: original.href } : {}),
      ...(typeof original?.isAniListFallback === "boolean"
        ? { isAniListFallback: original.isAniListFallback }
        : {}),
    } as MediaItem;
  });
};

export const fetchAnimeShowcaseRows = async (
  format: AnimeHubGenreFormat,
  selectedGenre?: string,
): Promise<
  Array<{ rowId: string; title: string; href: string; items: MediaItem[] }>
> => {
  const links = getAnimeHubLinks();
  const genreFormat = format === "movie" ? "MOVIE" : undefined;
  const genre =
    selectedGenre &&
    (ANIME_HUB_GENRES as readonly string[]).includes(selectedGenre)
      ? selectedGenre
      : ANIME_HUB_GENRES[0];

  // Only the requested genre is fetched/enriched. The remaining genres are
  // returned as metadata-only rows so the client can lazy-load them on demand.
  const raw = await fetchAnimeHubGenreRow(format, genre);
  const enriched = await enrichAnimeHubStandardRowFast(raw);
  const items = pickHubCarouselItems(enriched, ANIME_HUB_ROW_GENRE);

  return ANIME_HUB_GENRES.map((rowGenre) => ({
    rowId: animeShowcaseRowId(rowGenre),
    title: rowGenre,
    href: links.genre(rowGenre, genreFormat),
    items:
      rowGenre === genre ? slimAnimeShowcaseItems(items) : ([] as MediaItem[]),
  }));
};
