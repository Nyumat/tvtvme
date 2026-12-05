import { omitHiddenCatalogListings } from "@/lib/catalog/hidden-catalog-listing";
import type { PersonSearchResult } from "@/hooks/use-people-search";
import type {
  MovieWithMediaType,
  Person,
  TvShowWithMediaType,
} from "@/tmdb/models";

function isMovieCredit(
  credit: MovieWithMediaType | TvShowWithMediaType,
): credit is MovieWithMediaType {
  return credit.media_type === "movie";
}

/** Shape a catalog person the same way person search does, so the profile card can render it. */
export function toPersonSearchResult(person: Person): PersonSearchResult {
  return {
    id: person.id,
    name: person.name,
    profile_path: person.profile_path,
    known_for_department: person.known_for_department,
    known_for: omitHiddenCatalogListings(person.known_for ?? []).map(
      (credit) =>
        isMovieCredit(credit)
          ? {
              id: credit.id,
              title: credit.title,
              poster_path: credit.poster_path,
              backdrop_path: credit.backdrop_path,
              popularity: credit.popularity,
              vote_average: credit.vote_average,
              release_date: credit.release_date,
              media_type: credit.media_type,
            }
          : {
              id: credit.id,
              name: credit.name,
              poster_path: credit.poster_path,
              backdrop_path: credit.backdrop_path,
              popularity: credit.popularity,
              vote_average: credit.vote_average,
              first_air_date: credit.first_air_date,
              media_type: credit.media_type,
            },
    ),
  };
}
