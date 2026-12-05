import { JsonLdScript } from "@/components/seo/json-ld-script";
import { TvShowDetailTabPanels } from "@/components/tvshow/tv-show-detail-tab-panels";
import { getCachedTvShowDetail } from "@/lib/media-detail-cache";
import { buildTvStructuredData } from "@/lib/seo/structured-data";
import { generateMediaMetadata } from "@/utils/media-metadata-helpers";
import { Metadata } from "next";

type Props = {
  params: Promise<{ id: string }>;
};

export const instant = false;

async function getPageTvShowDetail(id: string) {
  "use cache";
  return getCachedTvShowDetail(id, { animeCatalog: true }).catch(() => null);
}

export default async function AnimeDetailPage(props: Props) {
  const { id } = await props.params;
  const tvShow = await getPageTvShowDetail(id);

  return (
    <>
      {tvShow ? (
        <JsonLdScript
          data={buildTvStructuredData(tvShow, id, { path: `/anime/${id}` })}
        />
      ) : null}
      <TvShowDetailTabPanels />
    </>
  );
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { id } = await props.params;
  const tvShow = await getPageTvShowDetail(id);
  const base = await generateMediaMetadata({
    media: tvShow,
    mediaType: "tv",
    mediaId: id,
    path: `/anime/${id}`,
  });
  if (!tvShow || !("name" in tvShow)) return base;
  const year = tvShow.first_air_date
    ? new Date(tvShow.first_air_date).getFullYear()
    : "";
  const nameWithYear = year ? `${tvShow.name} (${year})` : tvShow.name;

  return { ...base, title: `${nameWithYear} | tvtvme` };
}
