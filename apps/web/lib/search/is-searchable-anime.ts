import type { AniListMedia } from "@/lib/anilist-shared";
import { isHiddenAniListListing } from "@/lib/catalog/hidden-catalog-listing";

// Apply before enrichment so adult artwork never enters search results.
export const isSearchableAnime = (media: AniListMedia): boolean =>
  media.type === "ANIME" && !isHiddenAniListListing(media);
