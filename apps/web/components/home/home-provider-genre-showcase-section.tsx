import { HomeProviderGenreShowcase } from "@/components/home/home-provider-genre-showcase";
import type { ProviderWatchBrand } from "@/components/provider/provider-watch-select";
import type { MediaItem } from "@/lib/domain/typings";
import {
  providerPopularCacheKey,
  type ProviderPopularCacheKey,
} from "@/lib/provider-popular-shared";
import { getProviderCatalog } from "@/lib/server/provider-catalog-data";
import { applyCatalogHourCacheLife } from "@/lib/server/route-cache-life";
import {
  getWatchProviderBrands,
  type WatchProviderBrand,
} from "@/lib/watch-providers";

const toClientProvider = (
  provider: Awaited<ReturnType<typeof getWatchProviderBrands>>[number],
): ProviderWatchBrand => ({
  id: provider.id,
  name: provider.name,
  logoPath: provider.logoPath,
  localLogo: provider.localLogo,
  surface: provider.surface,
});

const loadProviderItems = async (
  provider: WatchProviderBrand,
  mediaType: "movie" | "tv",
): Promise<MediaItem[] | null> => {
  try {
    const catalog = await getProviderCatalog(provider, mediaType);
    return catalog.items;
  } catch (error) {
    console.error(
      `Error loading ${mediaType} titles for ${provider.name}:`,
      error,
    );
    return null;
  }
};

export async function HomeProviderGenreShowcaseSection() {
  "use cache";
  applyCatalogHourCacheLife();

  const providers = await getWatchProviderBrands();
  if (providers.length === 0) {
    return null;
  }

  const defaultProvider = providers[0];
  const providerId = String(defaultProvider.id);
  const movies = await loadProviderItems(defaultProvider, "movie");
  const initialItemsByKey: Partial<
    Record<ProviderPopularCacheKey, MediaItem[]>
  > = {};
  if (movies) {
    initialItemsByKey[providerPopularCacheKey(providerId, "movie")] = movies;
  }

  return (
    <HomeProviderGenreShowcase
      providers={providers.map(toClientProvider)}
      defaultProviderId={defaultProvider.id}
      initialItemsByKey={initialItemsByKey}
    />
  );
}
