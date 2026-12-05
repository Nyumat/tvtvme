import { AniListFiltersDynamic } from "@/components/anilist/anilist-filters-dynamic";
import {
  AnimeHubAiringCarousel,
  AnimeHubHero,
  AnimeHubMoviesCarousel,
  AnimeHubPopularCarousel,
  AnimeHubRankedRow,
  AnimeHubSeasonCarousel,
  AnimeHubTrendingCarousel,
} from "@/components/anilist/anime-hub-sections";
import { CatalogCategoryShowcaseServer } from "@/components/catalog/catalog-category-showcase-server";
import { IndexFeatureHeroFallback } from "@/components/catalog/index-feature-hero-fallback";
import { AnimeResultsGrid } from "@/components/anilist/anime-results-grid";
import { CatalogPageShell } from "@/components/catalog/catalog-page-shell";
import { IndexPage } from "@/components/catalog/index-page";
import {
  CatalogGridFallback,
  CatalogRankedRowFallback,
  CatalogRowFallback,
  RecentlyWatchedRowFallback,
} from "@/components/catalog/catalog-suspense-fallbacks";
import { RecentlyWatchedRow } from "@/components/home/recently-watched-row";
import { AnimeIndexHubLoading } from "@/components/layout/page-loading/catalog-hub-loading";
import { Button } from "@/components/ui/button";
import {
  ANIME_BROWSE_PATH,
  isAniListResultsLayout,
  parseAniListSearchParams,
} from "@/lib/anilist-shared";
import { normalizeRouteSearchParams } from "@/lib/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";

type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const DEFAULT_ANIME_DESCRIPTION =
  "Browse anime discovery rows powered by AniList.";

const pageDescription = (
  params: ReturnType<typeof parseAniListSearchParams>,
) => {
  if (params.query) return `AniList results for "${params.query}"`;
  if (params.genres.length > 0) {
    return `Anime filtered by ${params.genres.join(", ")}`;
  }
  if (params.season && params.year) {
    return `${params.season} ${params.year} anime`;
  }
  return undefined;
};

export async function generateMetadata({
  searchParams,
}: PageProps): Promise<Metadata> {
  const raw = await searchParams;
  const sp = normalizeRouteSearchParams(raw);
  const params = parseAniListSearchParams(sp);
  const description = pageDescription(params) ?? DEFAULT_ANIME_DESCRIPTION;

  return {
    title: "Anime | tvtvme",
    description,
    openGraph: {
      title: "Anime | tvtvme",
      description,
      type: "website",
      siteName: "tvtvme",
    },
  };
}

const toPageNumber = (value: string | undefined) => {
  const page = Number.parseInt(value ?? "1", 10);
  return Number.isInteger(page) && page > 0 ? page : 1;
};

const redirectLegacyAnimeModeParam = (sp: Record<string, string>) => {
  if (sp.mode !== "results") return;

  const { mode: _mode, ...rest } = sp;
  const next = new URLSearchParams(rest);
  const query = next.toString();
  redirect(query ? `/anime?${query}` : ANIME_BROWSE_PATH);
};

const AnimeHubHome = ({ chrome }: { chrome?: ReactNode }) => (
  <>
    <AnimeHubHero />

    {chrome}

    <Suspense fallback={<RecentlyWatchedRowFallback bleed />}>
      <RecentlyWatchedRow bleed scope="anime" />
    </Suspense>

    <Suspense fallback={<CatalogRankedRowFallback bleed />}>
      <AnimeHubRankedRow />
    </Suspense>

    <Suspense fallback={<CatalogRowFallback bleed />}>
      <AnimeHubTrendingCarousel />
    </Suspense>

    <Suspense fallback={<CatalogRowFallback bleed />}>
      <AnimeHubPopularCarousel />
    </Suspense>

    <Suspense fallback={<CatalogRowFallback bleed />}>
      <AnimeHubSeasonCarousel />
    </Suspense>

    <Suspense fallback={<CatalogRowFallback bleed />}>
      <AnimeHubAiringCarousel />
    </Suspense>

    <Suspense fallback={<CatalogRowFallback bleed />}>
      <AnimeHubMoviesCarousel />
    </Suspense>

    <Suspense fallback={<CatalogRowFallback bleed />}>
      <CatalogCategoryShowcaseServer pageKey="anime" />
    </Suspense>
  </>
);

export default function AnimePage(props: PageProps) {
  return (
    <Suspense fallback={<AnimeIndexHubLoading />}>
      <AnimePageContent searchParams={props.searchParams} />
    </Suspense>
  );
}

async function AnimePageContent({
  searchParams,
}: {
  searchParams: PageProps["searchParams"];
}) {
  const raw = await searchParams;
  const sp = normalizeRouteSearchParams(raw);
  redirectLegacyAnimeModeParam(sp);

  const params = parseAniListSearchParams(sp);
  const currentPage = toPageNumber(sp.page);
  const isResultsLayout = isAniListResultsLayout(sp);

  if (!isResultsLayout) {
    return (
      <IndexPage background="hub">
        <AnimeHubHome
          chrome={
            <div className="flex flex-wrap items-center justify-end gap-2">
              {/* <Button asChild variant="outline">
                <Link href={ANIME_BROWSE_PATH}>All anime</Link>
              </Button> */}
            </div>
          }
        />
      </IndexPage>
    );
  }

  return (
    <CatalogPageShell
      title="Anime"
      backdrop={null}
      toolbar={<AniListFiltersDynamic serverParams={sp} />}
      action={
        <Button asChild variant="outline">
          <Link href="/anime">Anime home</Link>
        </Button>
      }
    >
      <AnimeResultsGrid params={params} page={currentPage} />
    </CatalogPageShell>
  );
}
