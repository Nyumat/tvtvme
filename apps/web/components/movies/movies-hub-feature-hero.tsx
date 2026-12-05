import { IndexFeatureHero } from "@/components/catalog/index-feature-hero";
import type { CatalogHubFeature } from "@/lib/server/catalog-hub-feature";

type MoviesHubFeatureHeroProps = {
  hubFeature: CatalogHubFeature | null;
};

export function MoviesHubFeatureHero({
  hubFeature,
}: MoviesHubFeatureHeroProps) {
  if (!hubFeature?.item) {
    return null;
  }

  return (
    <IndexFeatureHero
      item={hubFeature.item}
      items={hubFeature.items}
      mediaType="movie"
      priority
    />
  );
}
