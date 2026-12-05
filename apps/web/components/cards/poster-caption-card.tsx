"use client";

import { BackdropCardCaption } from "@/components/cards/backdrop-card-caption";
import {
  getBackdropPath,
  getDisplayTitle,
  getPosterPath,
} from "@/lib/cards/selectors";
import type { CanonicalMediaCard, MediaItem } from "@/lib/domain/typings";
import { useMediaCardPrefetch } from "@/hooks/use-media-card-prefetch";
import { CardSharedElement } from "@/components/view-transitions/media-view-transition";
import { useMediaViewTransitionName } from "@/hooks/use-media-view-transition-name";
import { cn } from "@/lib/utils";
import { tmdbImage } from "@/tmdb/utils";
import { type ComponentProps, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";

type PosterCaptionCardProps = {
  item: CanonicalMediaCard | MediaItem;
  href?: string;
  /** Optional overlay inside the poster frame (e.g. rank ribbon). */
  frameOverlay?: ReactNode;
  className?: string;
  presentation?: "poster" | "backdrop";
  captionProps?: Omit<ComponentProps<typeof BackdropCardCaption>, "item">;
  onPreview?: () => void;
  previewId?: string;
  onNavigate?: () => void;
};

/**
 * Flat poster card: image, optional frame overlay, and a plain caption
 * (title + rating · year · type) below. No hover-reveal chrome.
 */
export function PosterCaptionCard({
  item,
  href,
  frameOverlay,
  className,
  presentation = "poster",
  captionProps,
  onPreview,
  previewId,
  onNavigate,
}: PosterCaptionCardProps) {
  const title = getDisplayTitle(item);
  const backdropPath =
    presentation === "backdrop" ? getBackdropPath(item) : null;
  const posterPath = getPosterPath(item) || getBackdropPath(item);
  const posterUrl = backdropPath
    ? tmdbImage.backdrop(backdropPath, "w780")
    : posterPath
      ? tmdbImage.poster(posterPath, "w342")
      : undefined;
  const posterSrcSet = backdropPath
    ? tmdbImage.backdropSrcSet(backdropPath)
    : posterPath
      ? tmdbImage.posterSrcSet(posterPath)
      : undefined;
  const linkHref =
    href ||
    ("href" in item && typeof item.href === "string"
      ? item.href
      : `/${item.media_type === "tv" ? "tvshows" : "movies"}/${item.id}`);
  const { schedulePrefetch, cancelPrefetch } = useMediaCardPrefetch(
    item,
    linkHref,
  );
  const {
    morphName: mediaMorphName,
    instanceId: mediaTransitionInstanceId,
    activateForNavigationSync: activateMediaTransitionSync,
  } = useMediaViewTransitionName(linkHref);

  return (
    <div
      className={cn("space-y-2", className)}
      data-vt-instance-id={mediaTransitionInstanceId}
      onPointerEnter={schedulePrefetch}
      onPointerLeave={cancelPrefetch}
      onPointerDown={activateMediaTransitionSync}
      onTouchStart={() => {
        schedulePrefetch();
        activateMediaTransitionSync();
      }}
    >
      <div
        data-catalog-card-artwork=""
        className={cn(
          "relative shrink-0 overflow-hidden rounded-lg border border-white/12 bg-card/40 shadow-lg shadow-black/10",
          presentation === "backdrop" ? "aspect-video" : "aspect-2/3",
        )}
      >
        {posterUrl ? (
          <CardSharedElement
            morphName={mediaMorphName}
            className="absolute inset-0 size-full"
          >
            {posterSrcSet ? (
              <img
                src={posterUrl}
                srcSet={posterSrcSet}
                sizes="(max-width: 640px) 44vw, (max-width: 768px) 32vw, 20vw"
                alt={title}
                className="pointer-events-none absolute inset-0 size-full object-cover"
                loading="lazy"
                draggable={false}
              />
            ) : (
              <Image
                src={posterUrl}
                alt={title}
                fill
                className="pointer-events-none object-cover"
                sizes="(max-width: 640px) 44vw, (max-width: 768px) 32vw, 20vw"
                loading="lazy"
                draggable={false}
              />
            )}
          </CardSharedElement>
        ) : (
          <div className="pointer-events-none absolute inset-0 bg-linear-to-br from-pink-500/20 to-pink-500/5" />
        )}
        {onPreview ? (
          <button
            type="button"
            id={previewId}
            onClick={onPreview}
            className="absolute inset-0 z-30 cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
            aria-haspopup="dialog"
            aria-label={`Preview ${title}`}
          />
        ) : (
          <Link
            href={linkHref}
            className="absolute inset-0 z-30"
            prefetch={true}
            aria-label={title || "Open title"}
            onPointerDown={activateMediaTransitionSync}
            onClick={() => onNavigate?.()}
          />
        )}
        {frameOverlay}
      </div>
      <BackdropCardCaption
        item={item}
        className="space-y-1.5"
        {...captionProps}
      />
    </div>
  );
}
