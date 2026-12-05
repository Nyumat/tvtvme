import { mapMediaListToCanonicalCardsValue } from "@/lib/cards/mappers";
import type { CanonicalMediaCard } from "@/lib/domain/typings";
import type { MediaItem } from "@/lib/domain/typings";

const readSourceAnilistId = (
  item: MediaItem | CanonicalMediaCard,
): number | null => {
  if (
    "sourceAnilistId" in item &&
    typeof item.sourceAnilistId === "number" &&
    Number.isInteger(item.sourceAnilistId)
  ) {
    return item.sourceAnilistId;
  }
  return null;
};

const isAnilistOnlyHref = (href: string): boolean =>
  /\/(?:tvshows\/anilist-\d+|anime\/(?:anilist-)?\d+)/i.test(href);

const normalizeSearchTitle = (value: string): string =>
  value
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const getSearchCardTitle = (card: CanonicalMediaCard): string =>
  card.title || card.name || "";

export const rankSearchMediaResults = (
  results: CanonicalMediaCard[],
  query: string,
): CanonicalMediaCard[] => {
  const normalizedQuery = normalizeSearchTitle(query.trim());
  if (!normalizedQuery || results.length <= 1) return results;

  // All search sources now supply TMDB popularity, or zero when unavailable.
  const popularity = (card: CanonicalMediaCard): number =>
    Number.isFinite(card.popularity) ? Math.max(0, card.popularity ?? 0) : 0;
  const scored = results.map((card, index) => {
    const title = normalizeSearchTitle(getSearchCardTitle(card));
    const relevance =
      title === normalizedQuery
        ? 3
        : title.startsWith(normalizedQuery + " ")
          ? 2
          : title.includes(normalizedQuery)
            ? 1
            : 0;
    return { card, index, relevance, popularity: popularity(card) };
  });

  return scored
    .sort(
      (left, right) =>
        right.popularity - left.popularity ||
        right.relevance - left.relevance ||
        left.index - right.index,
    )
    .map((entry) => entry.card);
};

const dedupeAnilistAgainstTmdb = (
  tmdbCards: CanonicalMediaCard[],
  anilistCards: CanonicalMediaCard[],
): CanonicalMediaCard[] => {
  const tmdbIds = new Set(tmdbCards.map((card) => card.id));
  const seenAnilistIds = new Set<number>();

  return anilistCards.filter((card) => {
    const sourceAnilistId = readSourceAnilistId(card);
    if (sourceAnilistId !== null) {
      if (seenAnilistIds.has(sourceAnilistId)) {
        return false;
      }
      seenAnilistIds.add(sourceAnilistId);
    }

    if (tmdbIds.has(card.id)) {
      if (
        sourceAnilistId !== null &&
        sourceAnilistId !== card.id &&
        isAnilistOnlyHref(card.href)
      ) {
        return true;
      }
      if (!isAnilistOnlyHref(card.href)) {
        return false;
      }
    }

    return true;
  });
};

export const mergeSearchMediaResults = (
  tmdbCards: CanonicalMediaCard[],
  anilistItems: MediaItem[],
  options: { limit?: number; query?: string } = {},
): CanonicalMediaCard[] => {
  const anilistCards = mapMediaListToCanonicalCardsValue(anilistItems);
  const supplemental = dedupeAnilistAgainstTmdb(tmdbCards, anilistCards);

  let merged = [...tmdbCards, ...supplemental];

  if (options.query?.trim()) {
    merged = rankSearchMediaResults(merged, options.query);
  }

  if (typeof options.limit === "number" && options.limit > 0) {
    return merged.slice(0, options.limit);
  }

  return merged;
};
