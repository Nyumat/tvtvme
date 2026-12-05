import { resolveAnilistMovieTmdbRouteFromFribb } from "@/lib/anilist-movie-route";
import {
  buildAnilistTvDetailHref,
  fromAnilistTvRouteId,
  isAnimeAnilistRouteId,
  parseAnimeAnilistRouteId,
  toAnilistTvRouteSlug,
} from "@/lib/anilist-route-id";
import { resolveCanonicalAnilistEntries } from "@/lib/anilist-canonical-entry";
import { resolveCanonicalAnilistRouteFromFribb } from "@/lib/anilist-tv-detail";
import { ANIME_ENTRY_RESOLVED_HEADER } from "@/lib/server/anime-entry-redirect";
import { getFribbMapping } from "@/lib/fribb-mapping";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

const appendSearchParams = (
  href: string,
  searchParams: URLSearchParams,
): string => {
  const [path, query = ""] = href.split("?");
  const params = new URLSearchParams(query);
  for (const [key, value] of searchParams.entries()) {
    if (!params.has(key)) {
      params.set(key, value);
    }
  }
  const mergedQuery = params.toString();
  return mergedQuery ? `${path}?${mergedQuery}` : path;
};

const redirectToMovie = (
  tmdbMovieId: number,
  searchParams: URLSearchParams,
  anilistId: number,
) => {
  const params = new URLSearchParams(searchParams);
  params.set("anilistId", String(anilistId));
  const query = params.toString();
  redirect(
    query ? `/movies/${tmdbMovieId}?${query}` : `/movies/${tmdbMovieId}`,
  );
};

export async function resolveAnilistTvDetailRedirects(
  id: string,
): Promise<void> {
  if (!isAnimeAnilistRouteId(id)) {
    return;
  }

  const requestHeaders = await headers();
  const requestSearchParams = new URLSearchParams(
    requestHeaders.get("x-search-params") ?? "",
  );
  const entryAlreadyResolved =
    requestHeaders.get(ANIME_ENTRY_RESOLVED_HEADER) === "1";
  const entryAnilistId = parseAnimeAnilistRouteId(id);
  if (!entryAnilistId) {
    return;
  }

  const pageSlug = toAnilistTvRouteSlug(entryAnilistId);
  const [mappedMovieId, canonical, fribb] = await Promise.all([
    resolveAnilistMovieTmdbRouteFromFribb(entryAnilistId),
    resolveCanonicalAnilistRouteFromFribb(pageSlug),
    getFribbMapping(),
  ]);

  if (mappedMovieId) {
    redirectToMovie(mappedMovieId, requestSearchParams, entryAnilistId);
  }

  if (canonical) {
    const canonicalAnilistId = fromAnilistTvRouteId(canonical.slug);
    if (canonicalAnilistId !== entryAnilistId) {
      const canonicalHref = buildAnilistTvDetailHref(canonicalAnilistId, {
        season: canonical.season > 1 ? canonical.season : undefined,
      });
      redirect(appendSearchParams(canonicalHref, requestSearchParams));
    }
  }

  // A Fribb TV row is authoritative, including a one-season show. Ids with
  // no Fribb row can still come back from AniBridge as a one-id chain of
  // themselves (title search hit the original show). Those still need the
  // prequel walk, and it has to finish before the detail payload.
  if (!entryAlreadyResolved && !fribb[entryAnilistId]?.tv) {
    const live = await resolveCanonicalAnilistEntries([entryAnilistId]);
    const entry = live.get(entryAnilistId);
    if (entry && entry.rootAnilistId !== entryAnilistId) {
      redirect(
        appendSearchParams(
          buildAnilistTvDetailHref(entry.rootAnilistId, {
            season:
              entry.entrySeasonNumber > 1 ? entry.entrySeasonNumber : undefined,
          }),
          requestSearchParams,
        ),
      );
    }
  }

  // `/anime/1399` is AniList 1399. Never look that number up as a TMDB id.
  if (id !== pageSlug) {
    redirect(
      appendSearchParams(
        buildAnilistTvDetailHref(entryAnilistId),
        requestSearchParams,
      ),
    );
  }
}
