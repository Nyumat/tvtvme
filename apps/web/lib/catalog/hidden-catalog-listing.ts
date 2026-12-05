// tmdb leaves some erotic films adult:false, including futari ecchi / step up love story.
const EROTIC_TITLE_PATTERN =
  /エッチ|えっち(?!ゃ)|エロ|ノーパン|セックス|hentai|step up love story|futari ecchi|futari etchi|\b(?:porn|porno|xxx|softcore|hardcore|erotica|erotic|emmanuelle)\b/i;

export type CatalogPayloadKind =
  | "none"
  | "media-results"
  | "collection-parts"
  | "credits"
  | "people-known-for";

type GenreLabel = string | { name?: string | null } | null | undefined;

export type CatalogListingFields = {
  media_type?: string | null;
  adult?: boolean | null;
  isAdult?: boolean | null;
  title?: string | null;
  name?: string | null;
  original_title?: string | null;
  original_name?: string | null;
  genres?: readonly GenreLabel[] | null;
};

export type AniListListingFields = {
  isAdult?: boolean | null;
  title?: {
    romaji?: string | null;
    english?: string | null;
    native?: string | null;
  } | null;
  genres?: readonly string[] | null;
};

const genreLabel = (genre: GenreLabel): string => {
  if (typeof genre === "string") return genre;
  if (genre && typeof genre.name === "string") return genre.name;
  return "";
};

export const isHentaiGenreName = (genre: string): boolean =>
  genre.trim().toLowerCase() === "hentai";

const listingTitles = (item: CatalogListingFields): string =>
  [item.title, item.name, item.original_title, item.original_name]
    .filter(
      (value): value is string => typeof value === "string" && value.length > 0,
    )
    .join("\n");

export const isHiddenCatalogListing = (item: CatalogListingFields): boolean => {
  if (item.media_type === "person") return false;
  if (item.adult === true || item.isAdult === true) return true;
  if (item.genres?.some((genre) => isHentaiGenreName(genreLabel(genre)))) {
    return true;
  }
  return EROTIC_TITLE_PATTERN.test(listingTitles(item));
};

export const isHiddenAniListListing = (media: AniListListingFields): boolean =>
  isHiddenCatalogListing({
    isAdult: media.isAdult === true,
    title: media.title?.english,
    name: media.title?.romaji,
    original_title: media.title?.native,
    genres: media.genres,
  });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const genreNamesFromUnknown = (value: unknown): string[] | undefined => {
  if (!Array.isArray(value)) return undefined;
  const names = value.flatMap((genre) => {
    if (typeof genre === "string") return [genre];
    if (
      genre &&
      typeof genre === "object" &&
      "name" in genre &&
      typeof genre.name === "string"
    ) {
      return [genre.name];
    }
    return [];
  });
  return names;
};

export const isHiddenCatalogRecord = (
  value: unknown,
  fallbackTitle?: string | null,
): boolean => {
  if (!isRecord(value)) {
    return isHiddenCatalogListing({ title: fallbackTitle });
  }

  const title =
    typeof value.title === "string"
      ? value.title
      : (fallbackTitle ?? undefined);
  const fallback =
    typeof fallbackTitle === "string" && fallbackTitle !== title
      ? fallbackTitle
      : undefined;

  return isHiddenCatalogListing({
    media_type:
      typeof value.media_type === "string" ? value.media_type : undefined,
    adult: value.adult === true,
    isAdult: value.isAdult === true,
    title,
    name:
      typeof value.name === "string"
        ? fallback
          ? `${value.name}\n${fallback}`
          : value.name
        : fallback,
    original_title:
      typeof value.original_title === "string"
        ? value.original_title
        : undefined,
    original_name:
      typeof value.original_name === "string" ? value.original_name : undefined,
    genres: genreNamesFromUnknown(value.genres),
  });
};

export const omitHiddenCatalogListings = <T>(items: readonly T[]): T[] =>
  items.filter((item) => !isHiddenCatalogRecord(item));

const stripKnownFor = <T>(item: T): T => {
  if (!isRecord(item) || !Array.isArray(item.known_for)) return item;
  return {
    ...item,
    known_for: omitHiddenCatalogListings(item.known_for),
  };
};

export const sanitizeCatalogPayload = <T>(
  payload: T,
  kind: CatalogPayloadKind,
): T => {
  if (!isRecord(payload)) return payload;

  switch (kind) {
    case "none":
      return payload;
    case "media-results": {
      if (!Array.isArray(payload.results)) return payload;
      return {
        ...payload,
        results: omitHiddenCatalogListings(payload.results).map(stripKnownFor),
      } as T;
    }
    case "collection-parts": {
      if (!Array.isArray(payload.parts)) return payload;
      return {
        ...payload,
        parts: omitHiddenCatalogListings(payload.parts),
      } as T;
    }
    case "credits": {
      return {
        ...payload,
        ...(Array.isArray(payload.cast)
          ? { cast: omitHiddenCatalogListings(payload.cast) }
          : {}),
        ...(Array.isArray(payload.crew)
          ? { crew: omitHiddenCatalogListings(payload.crew) }
          : {}),
      } as T;
    }
    case "people-known-for": {
      if (!Array.isArray(payload.results)) return payload;
      return {
        ...payload,
        results: payload.results.map((person) => stripKnownFor(person)),
      } as T;
    }
    default: {
      const exhaustive: never = kind;
      return exhaustive;
    }
  }
};

export const tmdbListingKind = (endpoint: string): CatalogPayloadKind => {
  const path =
    endpoint
      .replace(/^https?:\/\/[^/]+\/3\//, "")
      .replace(/^\//, "")
      .split("?")[0] ?? "";

  if (
    /^(?:discover|trending)\//.test(path) ||
    /^search\/(?:movie|tv|multi)$/.test(path) ||
    /^(?:movie|tv)\/(?:popular|top_rated|now_playing|upcoming|on_the_air|airing_today)$/.test(
      path,
    ) ||
    /\/(?:recommendations|similar)$/.test(path)
  ) {
    return "media-results";
  }
  if (/^collection\/\d+$/.test(path)) return "collection-parts";
  if (
    /^person\/\d+\/(?:combined_credits|movie_credits|tv_credits)$/.test(path)
  ) {
    return "credits";
  }
  if (path === "person/popular" || path === "search/person") {
    return "people-known-for";
  }
  return "none";
};

export const withoutHiddenMediaResults = <
  T extends { results?: readonly unknown[] | null },
>(
  page: T,
): T => sanitizeCatalogPayload(page, "media-results");
