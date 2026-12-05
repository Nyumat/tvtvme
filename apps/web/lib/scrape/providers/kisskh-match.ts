import type { ScrapeMediaType } from "../types";

export type KisskhSearchHit = {
  id: number;
  title: string;
};

export type KisskhEpisode = {
  id: number;
  number: number;
};

export type KisskhDramaCandidate = {
  id: number;
  title: string;
  type?: string;
  episodes: KisskhEpisode[];
  releaseYear?: number | null;
};

export const KISSKH_DETAIL_LOOKUP_LIMIT = 4;

export const normalizeKisskhTitle = (value: string): string =>
  value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const isMovieType = (type: string | undefined): boolean =>
  (type ?? "").trim().toLowerCase() === "movie";

export const parseKisskhReleaseYear = (value: unknown): number | null => {
  // Older catalog entries share this placeholder timestamp across release years.
  if (typeof value !== "string" || value === "2021-08-21T13:30:09") {
    return null;
  }
  const year = Number.parseInt(value.slice(0, 4), 10);
  return Number.isFinite(year) ? year : null;
};

const KISSKH_YEAR_TOLERANCE = 1;

export const pickKisskhSearchHits = (
  hits: readonly KisskhSearchHit[],
  title: string,
  seasonNumber = 1,
): KisskhSearchHit[] => {
  const baseTitle = normalizeKisskhTitle(title);
  if (!baseTitle) {
    return [];
  }

  const normalized =
    seasonNumber > 1 ? `${baseTitle} season ${seasonNumber}` : baseTitle;
  return hits.filter((hit) => normalizeKisskhTitle(hit.title) === normalized);
};

export const pickKisskhDrama = (
  dramas: readonly KisskhDramaCandidate[],
  mediaType: ScrapeMediaType,
  options?: { year?: string },
): KisskhDramaCandidate | null => {
  if (dramas.length === 0) {
    return null;
  }

  // Strict type match only. A generic title like "Animals" exists as both a
  // TMDB movie (2026) and a KissKH TVSeries (2022) — falling back to
  // `dramas[0]` across types plays the wrong title.
  const typeMatched =
    mediaType === "movie"
      ? dramas.filter((drama) => isMovieType(drama.type))
      : dramas.filter((drama) => !isMovieType(drama.type));

  if (typeMatched.length === 0) {
    return null;
  }

  const expectedYear = Number.parseInt(options?.year ?? "", 10);
  if (!Number.isFinite(expectedYear)) {
    return typeMatched[0] ?? null;
  }

  const withKnownYear = typeMatched.filter(
    (drama) => typeof drama.releaseYear === "number",
  );
  if (withKnownYear.length === 0) {
    return typeMatched.length === 1 ? (typeMatched[0] ?? null) : null;
  }

  // Same title + same type can still collide across years, so require the
  // KissKH release year to be within tolerance of the TMDB year.
  return (
    withKnownYear.find(
      (drama) =>
        Math.abs((drama.releaseYear as number) - expectedYear) <=
        KISSKH_YEAR_TOLERANCE,
    ) ?? null
  );
};

export const pickKisskhEpisode = (
  episodes: readonly KisskhEpisode[],
  input: {
    mediaType: ScrapeMediaType;
    episodeNumber?: number;
  },
): KisskhEpisode | null => {
  if (episodes.length === 0) {
    return null;
  }

  if (input.mediaType === "movie") {
    // Movies are single-episode entries. Accepting episode 1 out of a
    // multi-episode series plays episode 1 of the wrong title (e.g. the
    // 8-episode "Animals" TVSeries for the "Animals" movie).
    if (episodes.length !== 1) {
      return null;
    }
    const only = episodes[0]!;
    return only.number === 1 ? only : null;
  }

  if (input.episodeNumber == null) {
    return null;
  }

  return (
    episodes.find((episode) => episode.number === input.episodeNumber) ?? null
  );
};
