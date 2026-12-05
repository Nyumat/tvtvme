"use client";

import { DetailHeroLoadingTransition } from "@/components/view-transitions/detail-hero-loading-transition";
import { HERO_STATIC_OVERLAY } from "@/lib/hero-overlay-gradient";

type DetailPageLoadingProps = {
  mediaType?: "tv" | "movie";
};

/**
 * Detail route Suspense fallback. It keeps a shared-element target on the
 * loading hero (named from the destination pathname) so a catalog card can
 * morph into the detail page even while the route content is still streaming.
 *
 * It pre-seeds the same chrome the real hero shows — the dimmed-corner gradient
 * overlay and a title/action placeholder — so the incoming snapshot already has
 * that shape and the text does not pop in after the morph completes.
 */
export function DetailPageLoading(_props: DetailPageLoadingProps = {}) {
  return (
    <DetailHeroLoadingTransition className="relative h-[100svh] min-h-[34rem] w-full overflow-hidden bg-black">
      <div className="absolute inset-0 animate-pulse bg-white/[0.06]" />

      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 z-10"
        style={{ backgroundImage: HERO_STATIC_OVERLAY }}
      />

      <div className="absolute inset-x-0 bottom-0 z-20 px-4 pb-14 sm:px-6 sm:pb-16 lg:px-8">
        <div className="mx-auto w-full space-y-4 md:max-w-7xl lg:max-w-8xl">
          <div className="h-9 w-2/3 max-w-sm animate-pulse rounded-md bg-white/15 sm:h-11" />
          <div className="flex items-center gap-3">
            <div className="h-10 w-28 animate-pulse rounded-full bg-white/20" />
            <div className="h-10 w-24 animate-pulse rounded-full bg-white/10" />
          </div>
        </div>
      </div>
    </DetailHeroLoadingTransition>
  );
}
