"use client";

import useMedia from "@/hooks/useMedia";
import { MediaItem } from "@/lib/domain/typings";
import { CatalogCarouselTileSkeleton } from "@/components/catalog/catalog-card-skeletons";
import {
  carouselItemClassName,
  useCatalogCardStyle,
} from "@/lib/catalog-card-presentation";
import dynamic from "next/dynamic";
import type { RankedContentRowProps } from "./ranked-content-row";
import type { StandardContentRowProps } from "./standard-content-row";
import type { VirtualizedContentRowProps } from "./virtualized-content-row";

export type ContentRowVariant = "standard" | "ranked";
export interface ContentRowProps {
  title: string;
  items: MediaItem[];
  href: string;
  variant?: ContentRowVariant;
  contentRating?: Record<number, string | null>;
  onLoadMore?: () => Promise<MediaItem[]>;
  hasMoreItems?: boolean;
  bleed?: boolean;
}

/**
 * While a lazily-imported row loads, reserve a full row's height (header +
 * card track). Returning `null` collapses the row to zero height, which shifts
 * every row below it — and breaks scroll restoration when returning from a
 * detail page to the row a user came from.
 */
const LoadingRow = () => {
  const catalogCardStyle = useCatalogCardStyle();
  return (
    <section aria-hidden className="space-y-4">
      <div className="h-6 w-40 animate-pulse rounded bg-muted/40" />
      <div className="flex gap-3 overflow-hidden lg:gap-4">
        {Array.from({ length: 6 }).map((_, index) => (
          <div key={index} className={carouselItemClassName(catalogCardStyle)}>
            <CatalogCarouselTileSkeleton style={catalogCardStyle} />
          </div>
        ))}
      </div>
    </section>
  );
};

const StandardContentRow = dynamic(
  () => import("./standard-content-row").then((m) => m.StandardContentRow),
  { ssr: false, loading: LoadingRow },
);

const RankedContentRow = dynamic(
  () => import("./ranked-content-row").then((m) => m.RankedContentRow),
  { ssr: false, loading: LoadingRow },
);

const VirtualizedContentRow = dynamic(
  () =>
    import("./virtualized-content-row").then((m) => m.VirtualizedContentRow),
  { ssr: false, loading: LoadingRow },
);

export function ContentRow(props: ContentRowProps) {
  const { variant = "standard", ...restProps } = props;
  const isDesktop = useMedia("(min-width: 768px)", false);
  const shouldVirtualize =
    variant === "standard" && isDesktop && (props.items?.length ?? 0) >= 24;

  const standardProps: StandardContentRowProps = restProps;
  const rankedProps: RankedContentRowProps = restProps;
  const virtualizedProps: VirtualizedContentRowProps = restProps;

  if (variant === "ranked") {
    return <RankedContentRow {...rankedProps} />;
  }

  if (shouldVirtualize) {
    return <VirtualizedContentRow {...virtualizedProps} />;
  }

  return <StandardContentRow {...standardProps} />;
}
