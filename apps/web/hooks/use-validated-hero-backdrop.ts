"use client";

import {
  isHeroBackdropWideEnough,
  MIN_HERO_BACKDROP_ASPECT_RATIO,
} from "@/lib/hero-backdrop-aspect";
import type { ResolvedHeroBackgroundImage } from "@/lib/hero-background-image";
import { useEffect, useRef, useState } from "react";

const backdropValidationCache = new Map<string, boolean>();
const MAX_VALIDATED_BACKDROPS = 256;

const cacheAcceptance = (key: string, accepted: boolean) => {
  backdropValidationCache.delete(key);
  backdropValidationCache.set(key, accepted);
  if (backdropValidationCache.size > MAX_VALIDATED_BACKDROPS) {
    const oldest = backdropValidationCache.keys().next().value;
    if (oldest !== undefined) backdropValidationCache.delete(oldest);
  }
};

const dimensionProbeUrl = (src: string) =>
  src
    .replace(
      /^https:\/\/image\.tmdb\.org\/t\/p\/(?:original|w\d+)\//,
      "https://image.tmdb.org/t/p/w300/",
    )
    .replace(
      /\/img\/insecure\/rs:fit:\d+:\d+\/plain\//,
      "/img/insecure/rs:fit:300:0/plain/",
    );

type UseValidatedHeroBackdropArgs = {
  heroImage: ResolvedHeroBackgroundImage | null;
  heroImageSrc: string | null;
  preferPosterWhenNoBackdrop: boolean;
  minAspectRatio?: number;
};

export type ValidatedHeroBackdropState = {
  /** True while probing backdrop dimensions. */
  isValidating: boolean;
  /** Use poster hero layout (blur + contained poster). */
  usePosterHero: boolean;
  /** Render the backdrop image layer. */
  showBackdropImage: boolean;
};

export const useValidatedHeroBackdrop = ({
  heroImage,
  heroImageSrc,
  preferPosterWhenNoBackdrop,
  minAspectRatio = MIN_HERO_BACKDROP_ASPECT_RATIO,
}: UseValidatedHeroBackdropArgs): ValidatedHeroBackdropState => {
  const imageKind = heroImage?.kind;
  const cacheKey = heroImageSrc ? `${minAspectRatio}|${heroImageSrc}` : null;
  const cachedAcceptance = cacheKey
    ? (backdropValidationCache.get(cacheKey) ?? null)
    : null;
  const [acceptance, setAcceptance] = useState({
    key: cacheKey,
    accepted: cachedAcceptance,
  });
  const backdropAccepted =
    acceptance.key === cacheKey ? acceptance.accepted : cachedAcceptance;
  const lastAcceptedRef = useRef<boolean | null>(cachedAcceptance);

  useEffect(() => {
    if (!preferPosterWhenNoBackdrop) return;

    const key = heroImageSrc ? `${minAspectRatio}|${heroImageSrc}` : null;
    if (imageKind !== "backdrop" || !heroImageSrc || !key) {
      setAcceptance({ key, accepted: false });
      lastAcceptedRef.current = false;
      return;
    }
    const cached = backdropValidationCache.get(key);
    if (cached !== undefined) {
      lastAcceptedRef.current = cached;
      setAcceptance({ key, accepted: cached });
      return;
    }

    const image = new Image();
    image.onload = () => {
      const accepted = isHeroBackdropWideEnough(
        image.naturalWidth,
        image.naturalHeight,
        minAspectRatio,
      );
      lastAcceptedRef.current = accepted;
      cacheAcceptance(key, accepted);
      setAcceptance({ key, accepted });
    };
    image.onerror = () => {
      lastAcceptedRef.current = false;
      setAcceptance({ key, accepted: false });
    };
    // Dimensions only need the aspect ratio; avoid decoding full hero art again.
    image.src = dimensionProbeUrl(heroImageSrc);

    return () => {
      image.onload = null;
      image.onerror = null;
      image.removeAttribute("src");
    };
  }, [imageKind, heroImageSrc, minAspectRatio, preferPosterWhenNoBackdrop]);

  const isPosterKind = heroImage?.kind === "poster";
  const isBackdropKind = heroImage?.kind === "backdrop";

  if (isPosterKind) {
    return {
      isValidating: false,
      usePosterHero: true,
      showBackdropImage: false,
    };
  }

  if (!preferPosterWhenNoBackdrop) {
    return {
      isValidating: false,
      usePosterHero: false,
      showBackdropImage: Boolean(heroImageSrc),
    };
  }

  if (!isBackdropKind || !heroImageSrc) {
    return {
      isValidating: false,
      usePosterHero: true,
      showBackdropImage: false,
    };
  }

  if (backdropAccepted === null) {
    if (lastAcceptedRef.current === false) {
      return {
        isValidating: true,
        usePosterHero: true,
        showBackdropImage: false,
      };
    }

    // Assume widescreen backdrop until probe finishes — avoids poster flash on load.
    return {
      isValidating: true,
      usePosterHero: false,
      showBackdropImage: Boolean(heroImageSrc),
    };
  }

  return {
    isValidating: false,
    usePosterHero: !backdropAccepted,
    showBackdropImage: backdropAccepted,
  };
};
