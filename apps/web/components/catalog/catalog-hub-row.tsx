"use client";

import {
  Carousel,
  CarouselContent,
  CarouselNext,
  CarouselPrevious,
} from "@/components/ui/carousel";
import { catalogHubRowTrackMinHeightClassName } from "@/lib/carousel-layout";
import { cn } from "@/lib/utils";
import { type ReactNode, useLayoutEffect, useRef } from "react";

export const catalogHubCarouselContentClassName = "-ml-3 lg:-ml-4";

const catalogHubCarouselArrowBaseClassName =
  "hidden top-[var(--catalog-rail-top,0px)] bottom-12 z-20 h-[var(--catalog-rail-height,auto)] w-14 translate-y-0 rounded-sm border-white/15 bg-linear-to-b from-black/15 via-black/50 to-black/15 text-white opacity-0 shadow-[0_4px_16px_#0003] backdrop-blur-sm transition-[opacity,border-color,box-shadow] duration-200 hover:border-white/35 hover:text-white hover:shadow-[0_4px_20px_#0006] dark:hover:border-white/35 group-hover/row:enabled:opacity-100 group-focus-within/row:enabled:opacity-100 disabled:opacity-0 focus-visible:ring-inset focus-visible:ring-white/90 focus-visible:ring-offset-0 motion-reduce:transition-none lg:inline-flex [&>svg]:size-6";

type CarouselResizeWatch = (
  emblaApi: unknown,
  entries: ResizeObserverEntry[],
) => boolean;

type CatalogHubRowCarouselProps = {
  bleed?: boolean;
  railPadding?: boolean;
  children: ReactNode;
  /** Return false while a slide width is animating so Embla does not snap mid-collapse. */
  watchResize?: CarouselResizeWatch;
};

export function CatalogHubRowCarousel({
  bleed = false,
  railPadding,
  children,
  watchResize,
}: CatalogHubRowCarouselProps) {
  const useRailPadding = railPadding ?? bleed;
  const rowRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const row = rowRef.current;
    const artwork = row?.querySelector("[data-catalog-card-artwork]");
    if (!row || !artwork) return;

    const alignRail = () => {
      const artworkHeight = artwork.getBoundingClientRect().height;
      const railHeight = artworkHeight * 0.8;
      row.style.setProperty("--catalog-rail-height", `${railHeight}px`);
      row.style.setProperty(
        "--catalog-rail-top",
        `${(artworkHeight - railHeight) / 2}px`,
      );
    };

    alignRail();
    const observer = new ResizeObserver(alignRail);
    observer.observe(artwork);
    return () => {
      observer.disconnect();
      row.style.removeProperty("--catalog-rail-height");
      row.style.removeProperty("--catalog-rail-top");
    };
  }, [children]);

  return (
    <div
      ref={rowRef}
      className={cn("relative", catalogHubRowTrackMinHeightClassName)}
    >
      <Carousel
        className="group/row"
        opts={{
          align: "start",
          slidesToScroll: "auto",
          dragFree: true,
          containScroll: "trimSnaps",
          ...(watchResize ? { watchResize } : {}),
        }}
      >
        <CarouselContent
          className={catalogHubCarouselContentClassName}
          viewportClassName={cn(
            useRailPadding ? "index-rail-padding" : undefined,
            "overflow-x-clip overflow-y-visible",
          )}
        >
          {children}
        </CarouselContent>
        <CarouselPrevious
          variant="ghost"
          className={cn(catalogHubCarouselArrowBaseClassName, "left-0")}
          aria-label="Scroll left"
        />
        <CarouselNext
          variant="ghost"
          className={cn(catalogHubCarouselArrowBaseClassName, "right-0")}
          aria-label="Scroll right"
        />
      </Carousel>
    </div>
  );
}

type CatalogHubRowProps = {
  ariaLabel: string;
  bleed?: boolean;
  railPadding?: boolean;
  reveal?: boolean;
  busy?: boolean;
  header?: ReactNode;
  children: ReactNode;
  className?: string;
  watchResize?: CarouselResizeWatch;
};

export function CatalogHubRow({
  ariaLabel,
  bleed = false,
  railPadding,
  reveal = false,
  busy,
  header,
  children,
  className,
  watchResize,
}: CatalogHubRowProps) {
  return (
    <section
      aria-label={ariaLabel}
      aria-busy={busy === true ? true : undefined}
      className={cn(
        reveal &&
          "max-lg:animate-none lg:animate-in lg:fade-in lg:slide-in-from-bottom-1 lg:duration-500 lg:fill-mode-both",
        bleed && "index-bleed",
        className,
      )}
    >
      {header}
      <CatalogHubRowCarousel
        bleed={bleed}
        railPadding={railPadding}
        watchResize={watchResize}
      >
        {children}
      </CatalogHubRowCarousel>
    </section>
  );
}

type CatalogHubRowToolbarProps = {
  bleed?: boolean;
  railPadding?: boolean;
  icon?: ReactNode;
  heading?: ReactNode;
  title?: string;
  titleAddon?: ReactNode;
  trailing?: ReactNode;
  toolbar?: boolean;
};

export function CatalogHubRowToolbar({
  bleed = false,
  railPadding,
  icon,
  heading,
  title,
  titleAddon,
  trailing,
  toolbar = false,
}: CatalogHubRowToolbarProps) {
  const useRailPadding = railPadding ?? bleed;
  const hasToolbarLayout = toolbar || Boolean(heading && trailing);

  return (
    <div
      className={cn(
        "content-row-header mb-4 flex min-w-0 gap-3 md:gap-4",
        hasToolbarLayout ? "items-end" : "items-baseline",
        heading && trailing ? "justify-between gap-x-4" : null,
        useRailPadding ? "index-rail-padding" : "px-1 md:px-0",
      )}
    >
      {icon ? <div className="shrink-0">{icon}</div> : null}

      <div
        className={cn(
          "flex gap-2.5",
          heading
            ? "min-w-0 w-fit max-w-full shrink-0 items-baseline"
            : "min-w-0 flex-1 items-baseline",
        )}
      >
        <span className="h-[1.2em] w-1 shrink-0 bg-pink-500" aria-hidden />
        {heading ?? (
          <>
            {title ? (
              <h2 className="min-w-0 truncate whitespace-nowrap text-xl font-semibold tracking-tight md:text-2xl">
                {title}
              </h2>
            ) : null}
            {titleAddon}
          </>
        )}
      </div>

      {trailing}
    </div>
  );
}
