"use client";

import {
  FEATURE_HERO_MAX_SCROLL_BLUR_PX,
  getFeatureHeroScrollBlurPx,
  getFeatureHeroScrollBlurRangePx,
} from "@/lib/feature-hero-scroll-blur";
import { indexHeroBackdropShellClassName } from "@/lib/hero-shell-layout";
import {
  HERO_CROSSFADE_DURATION_MS,
  HERO_CROSSFADE_EASE_CSS,
} from "@/lib/hero-crossfade";
import { HeroBackdropImage } from "./hero-backdrop-image";
import { useEffect, useRef, useState } from "react";

type FeatureHeroBackdropProps = {
  imageUrl: string;
  priority?: boolean;
  imageKind?: "backdrop" | "poster";
};

function FeatureHeroBackdropImage({
  imageUrl,
  priority,
  imageKind,
}: FeatureHeroBackdropProps) {
  const lastUrlRef = useRef(imageUrl);
  const idRef = useRef(0);
  const timeoutRef = useRef<number | null>(null);
  const [layers, setLayers] = useState<
    Array<{ id: number; url: string; kind?: "backdrop" | "poster" }>
  >([{ id: 0, url: imageUrl, kind: imageKind }]);

  useEffect(() => {
    if (lastUrlRef.current === imageUrl) return;
    lastUrlRef.current = imageUrl;

    idRef.current += 1;
    setLayers((current) => [
      ...current.slice(-1),
      { id: idRef.current, url: imageUrl, kind: imageKind },
    ]);

    if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    timeoutRef.current = window.setTimeout(() => {
      setLayers((current) => current.slice(-1));
      timeoutRef.current = null;
    }, HERO_CROSSFADE_DURATION_MS);

    return () => {
      if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    };
  }, [imageUrl]);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none relative h-full w-full overflow-hidden [mask-image:linear-gradient(to_bottom,black_40%,transparent_98%)]"
    >
      {layers.map(({ id, url, kind }, index) => {
        const isCurrent = index === layers.length - 1;
        return (
          <div
            key={id}
            className={`absolute inset-0 ${
              isCurrent
                ? "animate-in fade-in motion-reduce:animate-none"
                : "opacity-100"
            }`}
            style={
              isCurrent
                ? {
                    animationDuration: `${HERO_CROSSFADE_DURATION_MS}ms`,
                    animationTimingFunction: HERO_CROSSFADE_EASE_CSS,
                  }
                : undefined
            }
          >
            <div
              className="absolute inset-0"
              style={{
                filter: "blur(var(--hero-scroll-blur, 0px))",
                opacity: "var(--hero-scroll-opacity, 1)",
                transform: "scale(var(--hero-scroll-scale, 1))",
                transformOrigin: "top center",
              }}
            >
              <HeroBackdropImage
                src={url}
                imageKind={kind}
                alt=""
                fill
                priority={priority && isCurrent}
                sizes="100vw"
                className="object-cover object-top"
              />
            </div>
          </div>
        );
      })}
      <div className="absolute inset-0 bg-linear-to-t from-black/40 via-transparent to-transparent" />
      <div className="absolute inset-0 bg-linear-to-r from-black/40 via-transparent to-transparent" />
    </div>
  );
}

export function FeatureHeroStickyScrollBackdrop({
  imageUrl,
  priority,
  imageKind,
}: FeatureHeroBackdropProps) {
  const shellRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const desktopQuery = window.matchMedia("(min-width: 1024px)");

    let frame: number | null = null;
    let lastBlur = -1;
    const updateBlur = () => {
      frame = null;
      const node = shellRef.current;
      if (!node) return;
      const blur =
        motionQuery.matches || !desktopQuery.matches
          ? 0
          : getFeatureHeroScrollBlurPx(
              window.scrollY,
              getFeatureHeroScrollBlurRangePx(window.innerHeight),
            );
      if (blur === lastBlur) return;
      lastBlur = blur;
      const progress = Math.min(1, blur / FEATURE_HERO_MAX_SCROLL_BLUR_PX);
      node.style.setProperty("--hero-scroll-blur", `${blur}px`);
      node.style.setProperty(
        "--hero-scroll-scale",
        String(1 + progress * 0.06),
      );
      node.style.setProperty(
        "--hero-scroll-opacity",
        String(1 - progress * 0.18),
      );
    };
    const scheduleBlur = () => {
      if (frame === null) frame = requestAnimationFrame(updateBlur);
    };

    updateBlur();
    window.addEventListener("scroll", scheduleBlur, { passive: true });
    window.addEventListener("resize", scheduleBlur);
    motionQuery.addEventListener("change", scheduleBlur);
    desktopQuery.addEventListener("change", scheduleBlur);

    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", scheduleBlur);
      window.removeEventListener("resize", scheduleBlur);
      motionQuery.removeEventListener("change", scheduleBlur);
      desktopQuery.removeEventListener("change", scheduleBlur);
    };
  }, []);

  return (
    <div ref={shellRef} className={indexHeroBackdropShellClassName}>
      <div className="absolute top-0 left-1/2 z-0 h-full w-screen max-w-[100vw] -translate-x-1/2">
        <FeatureHeroBackdropImage
          imageUrl={imageUrl}
          priority={priority}
          imageKind={imageKind}
        />
      </div>
    </div>
  );
}
