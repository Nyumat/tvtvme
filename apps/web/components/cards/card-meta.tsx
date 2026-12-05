"use client";

import { getGenreName } from "@/components/content/genre-helpers";
import {
  getContentRatingDisplay,
  getCountryCodes,
  getDisplayYear,
  getGenreIds,
  getMediaLabel,
  getRatingDisplay,
  getRuntimeText,
  isAnimeSearchCard,
} from "@/lib/cards/selectors";
import type { CanonicalMediaCard, MediaItem } from "@/lib/domain/typings";
import { cn } from "@/lib/utils";
import { Clock, Star } from "lucide-react";
import type { ReactNode } from "react";

type CardMetaProps = {
  item: CanonicalMediaCard | MediaItem;
  showType?: boolean;
  showRuntime?: boolean;
  showContentRating?: boolean;
  maxGenres?: number;
  showGenres?: boolean;
  className?: string;
  variant?: "default" | "compact";
};

const Dot = () => (
  <span className="text-white/30" aria-hidden>
    ·
  </span>
);

const genreNames = (genreIds: number[], mediaType: "movie" | "tv") =>
  genreIds
    .map((genreId) => getGenreName(genreId, mediaType))
    .filter((name) => name !== "Unknown" && name !== "N/A");

export function CardMeta({
  item,
  showType = false,
  showRuntime = true,
  showContentRating = true,
  maxGenres = 3,
  showGenres = true,
  className,
  variant = "default",
}: CardMetaProps) {
  const isCompact = variant === "compact";
  const isAnimeItem = isAnimeSearchCard(item);
  const rating = getRatingDisplay(item);
  const runtime = getRuntimeText(item);
  const contentRating = getContentRatingDisplay(item);
  const countryCodes = getCountryCodes(item);
  const mediaType = item.media_type === "tv" ? "tv" : "movie";
  const names = isAnimeItem ? [] : genreNames(getGenreIds(item), mediaType);
  const visibleGenres = showGenres ? names.slice(0, maxGenres) : [];
  const hiddenGenres = showGenres ? names.slice(maxGenres) : [];
  const year = getDisplayYear(item);
  const typeLabel = showType ? getMediaLabel(item) : null;

  const parts: ReactNode[] = [];
  const push = (key: string, node: ReactNode) => {
    if (parts.length > 0) {
      parts.push(<Dot key={`${key}-dot`} />);
    }
    parts.push(<span key={key}>{node}</span>);
  };

  if (rating) {
    push(
      "rating",
      <span className="inline-flex items-center gap-1 text-white">
        <Star
          className={cn(
            "fill-yellow-400 text-yellow-400",
            isCompact ? "size-3" : "size-3.5",
          )}
          aria-hidden
        />
        <span className="font-medium tabular-nums">{rating}</span>
      </span>,
    );
  }

  if (year) push("year", year);

  if (showContentRating && contentRating) {
    push(
      "content-rating",
      <span className="font-medium uppercase tracking-wide text-white/80">
        {contentRating}
      </span>,
    );
  }

  if (showRuntime && runtime) {
    push(
      "runtime",
      <span className="inline-flex items-center gap-1">
        <Clock className="size-3" aria-hidden />
        {runtime}
      </span>,
    );
  }

  if (countryCodes.length > 0) push("country", countryCodes[0]);
  if (typeLabel) push("type", typeLabel);

  for (const name of visibleGenres) {
    push(`genre-${name}`, name);
  }

  if (hiddenGenres.length > 0) {
    push(
      "more-genres",
      <span
        className="text-white/55"
        title={hiddenGenres.join(", ")}
        aria-label={`Also ${hiddenGenres.join(", ")}`}
      >
        +{hiddenGenres.length}
      </span>,
    );
  }

  if (parts.length === 0) return null;

  return (
    <div className={className}>
      <p
        className={cn(
          "flex flex-wrap items-center gap-x-1.5 gap-y-1 text-white/70",
          isCompact ? "text-xs" : "text-sm",
        )}
      >
        {parts}
      </p>
    </div>
  );
}
