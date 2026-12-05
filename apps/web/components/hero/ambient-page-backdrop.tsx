"use client";

import { useIndexHeroTransition } from "@/components/catalog/index-hero-transition-context";
import {
  HERO_CROSSFADE_DURATION_MS,
  HERO_CROSSFADE_EASE_CSS,
} from "@/lib/hero-crossfade";
import { HeroBackdropImage } from "./hero-backdrop-image";
import { useEffect, useState } from "react";

export type PageBackdrop = {
  imageUrl: string;
  alt: string;
  priority?: boolean;
  imageKind?: "backdrop" | "poster";
};

type AmbientPageBackdropProps = {
  backdrop?: PageBackdrop | null;
};

export function AmbientPageBackdrop({ backdrop }: AmbientPageBackdropProps) {
  const transition = useIndexHeroTransition();
  const sharedBackdrop = transition?.backdrops[transition.activeIndex];
  const resolvedBackdrop =
    transition && sharedBackdrop !== undefined
      ? sharedBackdrop
      : (backdrop ?? null);
  const [visibleBackdrop, setVisibleBackdrop] = useState(
    resolvedBackdrop ?? null,
  );
  const [outgoingBackdrop, setOutgoingBackdrop] = useState<PageBackdrop | null>(
    null,
  );
  const [isTransitioning, setIsTransitioning] = useState(false);

  useEffect(() => {
    if (resolvedBackdrop?.imageUrl === visibleBackdrop?.imageUrl) return;
    setOutgoingBackdrop(visibleBackdrop);
    setVisibleBackdrop(resolvedBackdrop);
    setIsTransitioning(true);
    const frame = requestAnimationFrame(() => setIsTransitioning(false));
    const timeout = window.setTimeout(
      () => setOutgoingBackdrop(null),
      HERO_CROSSFADE_DURATION_MS,
    );
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
    };
  }, [resolvedBackdrop]);

  backdrop = visibleBackdrop;
  if (!backdrop?.imageUrl) {
    return null;
  }

  const renderBackdrop = (
    item: PageBackdrop,
    opacity: "opacity-0" | "opacity-100",
  ) => (
    <div
      key={item.imageUrl}
      className={`absolute inset-0 motion-reduce:transition-none transition-opacity ${opacity}`}
      style={{
        transitionDuration: `${HERO_CROSSFADE_DURATION_MS}ms`,
        transitionTimingFunction: HERO_CROSSFADE_EASE_CSS,
      }}
    >
      <div className="absolute -inset-8">
        <HeroBackdropImage
          src={item.imageUrl}
          imageKind={item.imageKind}
          alt=""
          fill
          sizes="(min-width: 1024px) 50vw, 1px"
          className="scale-110 object-cover opacity-50 blur-[32px] saturate-100"
        />
      </div>
      <div className="absolute inset-0 bg-linear-to-b from-white/5 to-transparent" />
    </div>
  );

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 hidden overflow-hidden bg-[#050505] lg:block"
      data-page-backdrop="image"
    >
      {outgoingBackdrop
        ? renderBackdrop(outgoingBackdrop, "opacity-100")
        : null}
      {renderBackdrop(backdrop, isTransitioning ? "opacity-0" : "opacity-100")}
    </div>
  );
}
