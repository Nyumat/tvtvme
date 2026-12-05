"use client";

import useMedia from "@/hooks/useMedia";
import { PosterCaptionCard } from "@/components/cards/poster-caption-card";
import {
  getDisplayTitle,
  getHref,
  isAnimeSearchCard,
} from "@/lib/cards/selectors";
import { useSearchCardStyle } from "./use-search-card-style";
import type { CanonicalMediaCard } from "@/lib/domain/typings";
import { requestDetailPlay } from "@/lib/playback/detail-autoplay-href";
import type { DetailPlayIntent } from "@/lib/playback/prepare-detail-playback";
import { usePrepareDetailPlayback } from "@/hooks/use-prepare-detail-playback";
import { resolveLocalTvWatchCoords } from "@/lib/tv-watch-target";
import { cn } from "@/lib/utils";
import { Info, Play } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import styles from "./search-gallery.module.css";

type SearchResultRowProps = {
  item: CanonicalMediaCard;
  query?: string;
  testIdPrefix?: string;
  className?: string;
  onPrefetch?: () => void;
  onNavigate?: () => void;
  showMediaType?: boolean;
};

export function SearchResultRow({
  item,
  query: _query,
  testIdPrefix = "search-result-row",
  className,
  onPrefetch,
  onNavigate,
  showMediaType = true,
}: SearchResultRowProps) {
  const router = useRouter();
  const title = getDisplayTitle(item);
  const href = getHref(item);
  const presentation = useSearchCardStyle();
  const { prepare, playIntentHandlers } = usePrepareDetailPlayback();
  const playIntent = (): DetailPlayIntent => {
    const mediaType =
      item.media_type === "tv" || isAnimeSearchCard(item) ? "tv" : "movie";
    return {
      href,
      mediaType,
      contentId: item.id,
      localCoords:
        mediaType === "tv" ? resolveLocalTvWatchCoords(item.id) : null,
    };
  };
  const canHover = useMedia(
    "(min-width: 769px) and (hover: hover) and (pointer: fine)",
    false,
  );

  return (
    <article
      onFocus={onPrefetch}
      className={cn(styles.tile, className)}
      data-testid={`${testIdPrefix}-${item.id}`}
      data-media-type={item.media_type}
    >
      <PosterCaptionCard
        item={item}
        href={href}
        presentation={presentation}
        className={styles.catalogCard}
        onNavigate={onNavigate}
        captionProps={{
          showType: showMediaType,
          singleLineTitle: true,
          titleTooltip: canHover,
          className: styles.caption,
        }}
        frameOverlay={
          <div className={styles.actions}>
            <button
              type="button"
              aria-label={`Play ${title}`}
              {...playIntentHandlers(playIntent())}
              onClick={(event) => {
                event.stopPropagation();
                const intent = playIntent();
                prepare(intent, true);
                onNavigate?.();
                requestDetailPlay(router, href, {
                  mediaType: intent.mediaType,
                  localCoords: intent.localCoords,
                });
              }}
            >
              <Play aria-hidden="true" />
            </button>
            <Link
              href={href}
              aria-label={`Details for ${title}`}
              onClick={(event) => {
                event.stopPropagation();
                onNavigate?.();
              }}
            >
              <Info aria-hidden="true" />
            </Link>
          </div>
        }
      />
    </article>
  );
}
