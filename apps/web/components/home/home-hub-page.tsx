import {
  CatalogRankedRowFallback,
  CatalogRowFallback,
  RecentlyWatchedRowFallback,
} from "@/components/catalog/catalog-suspense-fallbacks";
import { HomeHubFeatureHero } from "@/components/home/home-hub-feature-hero";
import { HomeProviderGenreShowcaseSection } from "@/components/home/home-provider-genre-showcase-section";
import {
  HomePopularMoviesCarousel,
  HomePopularTvCarousel,
} from "@/components/home/home-sections";
import { CatalogCategoryShowcaseServer } from "@/components/catalog/catalog-category-showcase-server";
import { HomeRecentlyWatched } from "@/components/home/recently-watched-row";
import { HomeTop10Today } from "@/components/home/home-top10-today";
import { HomeUpNextSection } from "@/components/home/home-up-next-section";
import { IndexPage } from "@/components/catalog/index-page";
import { getCachedSiteFlags } from "@/lib/flags/site-flags-server";
import { getHomeMovieHubFeature } from "@/lib/server/catalog-hub-feature";
import { resolveHubIndexPageBackdrops } from "@/lib/server/hub-index-page";
import { applyCatalogHourCacheLife } from "@/lib/server/route-cache-life";
import { getSnapshotHomeHero } from "@/lib/server/hub-snapshots";
import { IndexFeatureHeroFallback } from "@/components/catalog/index-feature-hero-fallback";
import { Suspense, type ReactNode } from "react";

async function ResolvedHomeHero() {
  "use cache";
  applyCatalogHourCacheLife();
  const hubFeature = await getHomeMovieHubFeature();
  return <HomeHubFeatureHero hubFeature={hubFeature} />;
}

async function HomeTop10Section() {
  const flags = await getCachedSiteFlags();
  return flags.homeTop10 ? <HomeTop10Today /> : null;
}

export function HomeHubPage({
  becauseYouWatched,
}: {
  becauseYouWatched: ReactNode;
}) {
  // The bundled snapshot can paint immediately, even on a cold server cache.
  // Remote hero overrides and independent rows stream into their own boundaries.
  const snapshot = getSnapshotHomeHero();
  const firstItem = snapshot?.items[0];
  const hubFeature =
    snapshot && firstItem ? { ...snapshot, item: firstItem } : null;
  const { backdrop, heroBackdrops } = resolveHubIndexPageBackdrops(
    hubFeature,
    "movie",
  );

  return (
    <IndexPage
      background="hub"
      backdrop={backdrop}
      heroBackdrops={heroBackdrops}
    >
      <Suspense
        fallback={
          hubFeature ? (
            <HomeHubFeatureHero hubFeature={hubFeature} />
          ) : (
            <IndexFeatureHeroFallback />
          )
        }
      >
        <ResolvedHomeHero />
      </Suspense>

      <Suspense fallback={<CatalogRankedRowFallback bleed />}>
        <HomeTop10Section />
      </Suspense>

      <Suspense fallback={<CatalogRowFallback bleed />}>
        <HomeProviderGenreShowcaseSection />
      </Suspense>

      <Suspense fallback={<RecentlyWatchedRowFallback bleed />}>
        <HomeRecentlyWatched />
      </Suspense>

      <Suspense fallback={<RecentlyWatchedRowFallback bleed />}>
        <HomeUpNextSection />
      </Suspense>

      <Suspense fallback={<CatalogRowFallback bleed />}>
        {becauseYouWatched}
      </Suspense>

      <Suspense fallback={<CatalogRowFallback bleed />}>
        <HomePopularMoviesCarousel />
      </Suspense>

      <Suspense fallback={<CatalogRowFallback bleed />}>
        <HomePopularTvCarousel />
      </Suspense>

      <Suspense fallback={<CatalogRowFallback bleed />}>
        <CatalogCategoryShowcaseServer pageKey="movies" />
      </Suspense>
    </IndexPage>
  );
}
