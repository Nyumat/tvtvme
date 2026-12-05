import { IndexPage } from "@/components/catalog/index-page";
import { CatalogDiscoverHubLoading } from "@/components/layout/page-loading/catalog-hub-loading";
import {
  TvDiscoverContent,
  TvDiscoverHubPage,
  TvListCatalogSection,
} from "@/components/tv/tv-catalog-sections";
import { pages } from "@/config/pages";
import { getCatalogLayoutState } from "@/lib/catalog-page-state";
import { parseTvView, stripCatalogUiParams } from "@/lib/catalog-query";
import { getTvCatalogListCopy } from "@/lib/catalog-list-copy";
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
  const view = parseTvView(sp.view);
  const { title, description } =
    getDiscoverCatalogCopy(sp, "tv") ?? getTvCatalogListCopy(view);

  return buildCatalogMetadata({
    title,
    description: description || undefined,
    path: pages.tv.catalog.link,
  });
}

const toCatalogQueryParams = (
  sp: Record<string, string>,
): Record<string, string> =>
  stripCatalogUiParams(
    Object.fromEntries(Object.entries(sp).filter(([key]) => key !== "page")),
  );

export default function TvShowsCatalogPage(props: PageProps) {
  return (
    <Suspense fallback={<CatalogDiscoverHubLoading mediaType="tv" />}>
      <TvShowsCatalogContent searchParams={props.searchParams} />
    </Suspense>
  );
}

async function TvShowsCatalogContent({
  searchParams,
}: {
  searchParams: PageProps["searchParams"];
}) {
  const raw = await searchParams;
  const sp = normalizeRouteSearchParams(raw);
  const view = parseTvView(sp.view);
  const layoutState = getCatalogLayoutState(sp, view);
  const { title, description } =
    getDiscoverCatalogCopy(sp, "tv") ?? getTvCatalogListCopy(view);
  const catalogQueryParams = toCatalogQueryParams(sp);
  const indexHref = Object.keys(sp).length > 0 ? pages.tv.root.link : undefined;

  if (view === "discover") {
    if (layoutState.isHubLayout) {
      return <TvDiscoverHubPage searchParams={sp} />;
    }

    return (
      <IndexPage background="shader">
        <TvDiscoverContent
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
      <TvListCatalogSection
        searchParams={sp}
        title={title}
        description={description ?? ""}
        catalogQueryParams={catalogQueryParams}
        indexHref={indexHref}
      />
    </IndexPage>
  );
}
