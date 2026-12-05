"use client";

import { MarkContinueWatchingCompleteControl } from "@/components/home/mark-continue-watching-complete-control";
import { useHoverSound } from "@/components/providers/hover-sound-provider";
import { useMediaCardPrefetch } from "@/hooks/use-media-card-prefetch";
import { EpisodeIndicator } from "@/components/watchlist/watchlist";
import { useCatalogCardStyle } from "@/lib/catalog-card-presentation";
import type { EpisodeInfo } from "@/lib/domain/episodes";
import type { MediaItem } from "@/lib/domain/typings";
import {
  showsContinueWatchingProgress,
  type RecentlyWatchedItem,
} from "@/lib/playback/recently-watched";
import { cn } from "@/lib/utils";
import { tmdbImage } from "@/tmdb/utils";
import { Star } from "lucide-react";
import Image from "next/image";
import Link from "next/link";

export interface RecentlyWatchedCardProps {
  item: RecentlyWatchedItem;
  priority?: boolean;
  isMarkCompletePending?: boolean;
  onRemoveFromHistory?: () => void | Promise<void>;
  onMarkComplete?: () => void | Promise<void>;
  showProgress?: boolean;
  playAriaLabel?: string;
  episodeInfo?: EpisodeInfo | null;
  /** Explicit playback destination; defaults to the item's own href. */
  linkHref?: string;
  /** Show the unwatched backlog instead of the generic new-episode count. */
  showUnwatchedCount?: boolean;
}

const continueWatchingProgressFillClass =
  "bg-pink-500 shadow-[0_0_8px_rgba(236,72,153,0.55)]";
const continueWatchingProgressFallbackFillClass = "bg-pink-500/45";
const continueWatchingProgressTrackClass = "bg-white/15";

const Dot = () => (
  <span className="text-white/35" aria-hidden>
    ·
  </span>
);

export function RecentlyWatchedCard({
  item,
  priority = false,
  isMarkCompletePending = false,
  onMarkComplete,
  onRemoveFromHistory,
  showProgress = true,
  playAriaLabel,
  episodeInfo = null,
  linkHref,
  showUnwatchedCount = false,
}: RecentlyWatchedCardProps) {
  const playHoverSound = useHoverSound();
  const catalogCardStyle = useCatalogCardStyle();
  const resolvedHref = linkHref ?? item.href;

  const prefetchItem = {
    id: item.contentId,
    media_type: item.mediaType,
    title: item.title,
  } satisfies Pick<MediaItem, "id" | "media_type" | "title">;
  const { schedulePrefetch, cancelPrefetch } = useMediaCardPrefetch(
    prefetchItem as MediaItem,
    resolvedHref,
  );

  const isPosterStyle = catalogCardStyle === "poster";
  const imagePath = isPosterStyle
    ? (item.posterPath ?? item.backdropPath)
    : (item.backdropPath ?? item.posterPath);
  const imageUrl = imagePath
    ? isPosterStyle
      ? tmdbImage.poster(imagePath, "w342")
      : tmdbImage.backdrop(imagePath, "w780")
    : undefined;
  const imageSrcSet = imagePath
    ? isPosterStyle
      ? tmdbImage.posterSrcSet(imagePath)
      : tmdbImage.backdropSrcSet(imagePath)
    : undefined;

  const episodeLabel =
    item.mediaType === "tv" && item.seasonNumber && item.episodeNumber
      ? `S${item.seasonNumber} · E${item.episodeNumber}`
      : null;

  const rating =
    item.voteAverage != null && item.voteAverage > 0
      ? item.voteAverage.toFixed(1)
      : null;

  const showMeta = Boolean(episodeLabel || item.year || rating);

  const progressPercent =
    item.progressRatio != null ? Math.round(item.progressRatio * 100) : null;
  const showProgressBar = showProgress && showsContinueWatchingProgress(item);

  return (
    <div
      className="group flex w-full select-none flex-col gap-2"
      onPointerEnter={() => {
        playHoverSound?.();
        schedulePrefetch();
      }}
      onPointerLeave={() => {
        cancelPrefetch();
      }}
      onTouchStart={schedulePrefetch}
    >
      <div
        data-catalog-card-artwork=""
        className={cn(
          "relative overflow-hidden rounded-lg border border-white/12 bg-card/40 shadow-lg shadow-black/10 ring-1 ring-white/8 backdrop-blur-md",
          isPosterStyle ? "aspect-2/3" : "aspect-video",
        )}
      >
        {imageUrl ? (
          imageSrcSet ? (
            <img
              src={imageUrl}
              srcSet={imageSrcSet}
              sizes={
                isPosterStyle
                  ? "(max-width: 640px) 44vw, (max-width: 768px) 32vw, 20vw"
                  : "(max-width: 768px) 85vw, 28vw"
              }
              alt={item.title}
              className="pointer-events-none absolute inset-0 size-full object-cover"
              draggable={false}
              fetchPriority={priority ? "high" : undefined}
              loading={priority ? "eager" : "lazy"}
            />
          ) : (
            <Image
              src={imageUrl}
              alt={item.title}
              fill
              className="pointer-events-none object-cover"
              sizes={
                isPosterStyle
                  ? "(max-width: 640px) 44vw, (max-width: 768px) 32vw, 20vw"
                  : "(max-width: 768px) 85vw, 28vw"
              }
              draggable={false}
              priority={priority}
              loading={priority ? "eager" : "lazy"}
            />
          )
        ) : (
          <div className="pointer-events-none absolute inset-0 bg-linear-to-br from-pink-500/20 to-pink-500/5" />
        )}

        <div className="pointer-events-none absolute inset-0 bg-linear-to-t from-black/55 via-transparent to-transparent" />

        {onMarkComplete ? (
          <MarkContinueWatchingCompleteControl
            className="absolute top-2 right-2"
            title={item.title}
            isPending={isMarkCompletePending}
            onConfirm={onMarkComplete}
            onRemove={onRemoveFromHistory}
          />
        ) : null}

        {showProgressBar ? (
          <div
            className={cn(
              "pointer-events-none absolute inset-x-0 bottom-0 z-20 h-1",
              continueWatchingProgressTrackClass,
            )}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progressPercent ?? undefined}
            aria-label={
              progressPercent != null
                ? `${progressPercent}% watched`
                : "Watch progress unavailable"
            }
          >
            <div
              className={cn(
                "h-full rounded-r-full transition-[width] duration-500",
                progressPercent == null
                  ? cn("w-[6%]", continueWatchingProgressFallbackFillClass)
                  : continueWatchingProgressFillClass,
              )}
              style={
                progressPercent != null
                  ? { width: `${Math.max(progressPercent, 2)}%` }
                  : undefined
              }
            />
          </div>
        ) : null}

        <Link
          href={resolvedHref}
          className="absolute inset-0 z-40 cursor-pointer rounded-lg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
          aria-label={playAriaLabel ?? `Continue watching ${item.title}`}
          prefetch={true}
        />
      </div>

      <div className="pointer-events-none min-w-0 space-y-1 px-0.5">
        <p className="line-clamp-2 text-sm font-normal leading-snug text-white">
          {item.title}
        </p>
        {showMeta ? (
          <p className="flex flex-wrap items-center gap-x-1.5 text-xs font-normal text-white/70">
            {episodeLabel ? (
              <span className="font-medium text-white/85">{episodeLabel}</span>
            ) : null}
            {episodeLabel && (item.year || rating) ? <Dot /> : null}
            {item.year ? <span>{item.year}</span> : null}
            {item.year && rating ? <Dot /> : null}
            {rating ? (
              <span className="inline-flex items-center gap-1">
                <Star
                  className="size-3 shrink-0 fill-pink-500 text-pink-500 drop-shadow-[0_0_5px_rgba(236,72,153,0.55)]"
                  aria-hidden
                />
                {rating}
              </span>
            ) : null}
          </p>
        ) : null}
        {episodeInfo && item.mediaType === "tv" ? (
          <div className="pointer-events-none pt-0.5">
            <EpisodeIndicator
              contentId={item.contentId}
              mediaType="tv"
              episodeInfo={episodeInfo}
              showUnwatchedCount={showUnwatchedCount}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
