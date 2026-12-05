import { IndexPage } from "@/components/catalog/index-page";
import { CatalogDiscoverHubLoading } from "@/components/layout/page-loading/catalog-hub-loading";
import {
  MoviesDiscoverContent,
  MoviesDiscoverHubPage,
  MoviesListCatalogSection,
} from "@/components/movies/movies-catalog-sections";
import { pages } from "@/config/pages";
import { getCatalogLayoutState } from "@/lib/catalog-page-state";
import { parseMovieView, stripCatalogUiParams } from "@/lib/catalog-query";
import { getMovieCatalogListCopy } from "@/lib/catalog-list-copy";
import { getDiscoverCatalogCopy } from "@/lib/discover-page-copy";
import { normalizeRouteSearchParams } from "@/lib/utils";
import { buildCatalogMetadata } from "@/lib/seo/metadata";
import type { Metadata } from "next";
import { Suspense } from "react";

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({
  searchParams,
}: PageProps): Promise<Metadata> {
  const raw = await searchParams;
  const sp = normalizeRouteSearchParams(raw);
  const view = parseMovieView(sp.view);
  const { title, description } =
    getDiscoverCatalogCopy(sp, "movie") ?? getMovieCatalogListCopy(view);

  return buildCatalogMetadata({
    title,
    description: description || undefined,
    path: pages.movie.catalog.link,
  });
}

const toCatalogQueryParams = (
  sp: Record<string, string>,
): Record<string, string> =>
  stripCatalogUiParams(
    Object.fromEntries(Object.entries(sp).filter(([key]) => key !== "page")),
  );

export default function MoviesCatalogPage(props: PageProps) {
  return (
    <Suspense fallback={<CatalogDiscoverHubLoading mediaType="movie" />}>
      <MoviesCatalogContent searchParams={props.searchParams} />
    </Suspense>
  );
}

async function MoviesCatalogContent({
  searchParams,
}: {
  searchParams: PageProps["searchParams"];
}) {
  const raw = await searchParams;
  const sp = normalizeRouteSearchParams(raw);
  const view = parseMovieView(sp.view);
  const layoutState = getCatalogLayoutState(sp, view);
  const { title, description } =
    getDiscoverCatalogCopy(sp, "movie") ?? getMovieCatalogListCopy(view);
  const catalogQueryParams = toCatalogQueryParams(sp);
  const indexHref =
    Object.keys(sp).length > 0 ? pages.movie.root.link : undefined;

  if (view === "discover") {
    if (layoutState.isHubLayout) {
      return <MoviesDiscoverHubPage searchParams={sp} />;
    }

    return (
      <IndexPage background="shader">
        <MoviesDiscoverContent
          searchParams={sp}
          title={title}
          description={description ?? ""}
          catalogQueryParams={catalogQueryParams}
          indexHref={indexHref}
        />
      </IndexPage>
    );
  }

  return (
    <IndexPage>
      <MoviesListCatalogSection
        searchParams={sp}
        title={title}
        description={description ?? ""}
        catalogQueryParams={catalogQueryParams}
        indexHref={indexHref}
      />
    </IndexPage>
  );
}
