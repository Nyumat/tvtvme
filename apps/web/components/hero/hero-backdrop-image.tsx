"use client";

import type { ImgHTMLAttributes } from "react";
import { preload } from "react-dom";

const TMDB_IMAGE = /^https:\/\/image\.tmdb\.org\/t\/p\/(?:original|w\d+)\//;
const PROXY_IMAGE_SIZE = /\/img\/insecure\/rs:fit:\d+:\d+\/plain\//;

interface HeroBackdropImageProps
  extends Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "srcSet" | "alt"> {
  src: string;
  alt: string;
  priority?: boolean;
  fill?: boolean;
  imageKind?: "backdrop" | "poster";
}

/** Native srcset bypasses Next's global unoptimized setting for already sized art. */
export function HeroBackdropImage({
  src,
  alt,
  priority,
  fill,
  imageKind = "backdrop",
  sizes = "100vw",
  style,
  loading,
  fetchPriority,
  ...props
}: HeroBackdropImageProps) {
  const isTmdb = TMDB_IMAGE.test(src);
  const isProxy = PROXY_IMAGE_SIZE.test(src);
  const widths = isTmdb
    ? imageKind === "poster"
      ? [342, 500, 780]
      : [300, 780, 1280]
    : [300, 640, 780, 1280, 1920];
  const sizedUrl = (width: number) =>
    isTmdb
      ? src.replace(TMDB_IMAGE, `https://image.tmdb.org/t/p/w${width}/`)
      : src.replace(PROXY_IMAGE_SIZE, `/img/insecure/rs:fit:${width}:0/plain/`);
  const srcSet =
    isTmdb || isProxy
      ? widths.map((width) => `${sizedUrl(width)} ${width}w`).join(", ")
      : undefined;
  const fallbackSrc = isTmdb
    ? sizedUrl(imageKind === "poster" ? 780 : 1280)
    : src;

  if (priority) {
    preload(fallbackSrc, {
      as: "image",
      imageSrcSet: srcSet,
      imageSizes: sizes,
      fetchPriority: "high",
    });
  }

  return (
    <img
      {...props}
      src={fallbackSrc}
      srcSet={srcSet}
      sizes={sizes}
      alt={alt}
      loading={priority ? "eager" : (loading ?? "lazy")}
      fetchPriority={priority ? "high" : fetchPriority}
      decoding="async"
      style={
        fill
          ? {
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              ...style,
            }
          : style
      }
    />
  );
}
