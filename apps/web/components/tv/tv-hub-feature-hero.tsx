import { IndexFeatureHero } from "@/components/catalog/index-feature-hero";
import type { CatalogHubFeature } from "@/lib/server/catalog-hub-feature";
import { getTvPlayEligibleIds } from "@/lib/server/tv-play-eligibility";

type TvHubFeatureHeroProps = {
  hubFeature: CatalogHubFeature | null;
};

export function TvHubFeatureHero({ hubFeature }: TvHubFeatureHeroProps) {
  if (!hubFeature?.item) {
    return null;
  }

  const items = hubFeature.items?.length ? hubFeature.items : [hubFeature.item];

  return (
    <IndexFeatureHero
      item={hubFeature.item}
      items={hubFeature.items}
      mediaType="tv"
      priority
      playEligibleIds={getTvPlayEligibleIds(items.map((item) => item.id))}
    />
  );
}
