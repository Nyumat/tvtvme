"use client";

import {
  getDisplayTitle,
  getDisplayYear,
  getMediaLabel,
  getRatingDisplay,
} from "@/lib/cards/selectors";
import type { CanonicalMediaCard, MediaItem } from "@/lib/domain/typings";
import { cn } from "@/lib/utils";
import { Star } from "lucide-react";

type BackdropCardCaptionProps = {
  item: CanonicalMediaCard | MediaItem;
  /** When a title logo is shown above, omit the text title. */
  hideTitle?: boolean;
  className?: string;
  showType?: boolean;
  wrapTitle?: boolean;
  singleLineTitle?: boolean;
  titleTooltip?: boolean;
};

const Dot = () => (
  <span className="text-white/35" aria-hidden>
    ·
  </span>
);

/**
 * Plain caption under backdrop tiles: white title, single metadata line (no badges).
 */
export function BackdropCardCaption({
  item,
  hideTitle = false,
  showType = true,
  wrapTitle = false,
  singleLineTitle = false,
  titleTooltip = false,
  className,
}: BackdropCardCaptionProps) {
  const title = getDisplayTitle(item);
  const rating = getRatingDisplay(item);
  const year = getDisplayYear(item);
  const typeLabel = showType ? getMediaLabel(item) : null;

  const showMeta = Boolean(rating || year || typeLabel);

  return (
    <div className={cn("min-w-0 space-y-1 px-0.5", className)}>
      {!hideTitle && title ? (
        <p
          title={titleTooltip ? title : undefined}
          className={cn(
            "text-sm font-normal leading-snug text-white",
            singleLineTitle
              ? "truncate"
              : wrapTitle
                ? "break-words"
                : "line-clamp-2",
          )}
        >
          {title}
        </p>
      ) : null}
      {showMeta ? (
        <p className="flex flex-wrap items-center gap-x-1.5 text-xs font-normal text-white/70">
          {rating ? (
            <span className="inline-flex items-center gap-1">
              <Star
                className="size-3 shrink-0 fill-pink-500 text-pink-500 drop-shadow-[0_0_5px_rgba(236,72,153,0.55)]"
                aria-hidden
              />
              {rating}
            </span>
          ) : null}
          {rating && (year || typeLabel) ? <Dot /> : null}
          {year ? <span>{year}</span> : null}
          {year && typeLabel ? <Dot /> : null}
          {typeLabel ? <span>{typeLabel}</span> : null}
        </p>
      ) : null}
    </div>
  );
}
