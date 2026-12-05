import "server-only";

import {
  slimMediaItemsForRsc,
  type SlimmableMediaItem,
  type SlimMediaItemsOptions,
} from "@/lib/cards/catalog-dto";
import { enrichLocalizedCatalogBackdrops } from "@/lib/server/enrich-catalog-backdrops";

export const prepareCatalogRowItemsForRsc = async <
  T extends SlimmableMediaItem,
>(
  items: T[],
  options?: SlimMediaItemsOptions,
): Promise<T[]> => {
  const enriched = await enrichLocalizedCatalogBackdrops(items);
  return slimMediaItemsForRsc(enriched, options);
};
