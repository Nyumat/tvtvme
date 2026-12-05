import "server-only";

import { omitHiddenCatalogListings } from "@/lib/catalog/hidden-catalog-listing";
import type { HomeCollectionCard } from "@/lib/cards/catalog-dto";
import catalog from "@/data/collections/catalog.json";
import { cache } from "react";

export type HomeCollection = HomeCollectionCard;

export const getHomeCollections = cache(async (): Promise<HomeCollection[]> => {
  return (catalog as HomeCollection[])
    .map((collection) => ({
      ...collection,
      parts: omitHiddenCatalogListings(collection.parts),
    }))
    .filter((collection) => collection.parts.length > 0);
});
