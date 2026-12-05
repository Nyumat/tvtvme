import { IndexFeatureHero } from "@/components/catalog/index-feature-hero";
import type { CatalogHubFeature } from "@/lib/server/catalog-hub-feature";

type HomeHubFeatureHeroProps = {
  hubFeature: CatalogHubFeature | null;
};

export function HomeHubFeatureHero({ hubFeature }: HomeHubFeatureHeroProps) {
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
