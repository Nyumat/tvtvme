import type { PlayerSrc } from "@vidstack/react";
import { isDirectProgressiveTranscodePath } from "@tvtvme/playback";
import { match } from "ts-pattern";

export type ScrapeStreamKind = "hls" | "dash" | "mp4";

/** Infer kind from proxied play URL when the scrape payload omits streamKind. */
export const inferScrapeStreamKind = (
  playUrl: string,
  explicit?: ScrapeStreamKind | null,
): ScrapeStreamKind => {
  if (explicit === "dash" || explicit === "mp4" || explicit === "hls") {
    return explicit;
  }

  if (
    /\/asset\.mpd(?:[?#]|$)/i.test(playUrl) ||
    /\.mpd(?:[?#]|$)/i.test(playUrl)
  ) {
    return "dash";
  }

  if (
    /\/asset\.mp4(?:[?#]|$)/i.test(playUrl) ||
    /\.mp4(?:[?#]|$)/i.test(playUrl)
  ) {
    return "mp4";
  }

  if (
    /\/transcode\/playlist(?:[?#]|$)/i.test(playUrl) ||
    /\/direct\/transcode\/playlist(?:[?#]|$)/i.test(playUrl)
  ) {
    return "hls";
  }

  return "hls";
};

export const buildScrapeMediaPlayerSrc = (
  playUrl: string,
  streamKind: ScrapeStreamKind = "hls",
): PlayerSrc =>
  match(streamKind)
    .with("dash", () => ({
      src: playUrl,
      type: "application/dash+xml" as const,
    }))
    .with("mp4", () => ({ src: playUrl, type: "video/mp4" as const }))
    .with("hls", () => ({
      src: playUrl,
      type: "application/vnd.apple.mpegurl" as const,
    }))
    .exhaustive();

export function buildDirectMediaPlayerSrc(
  url: string,
  engine: "vidstack-direct" | "vidstack-hls",
  mime?: string,
): PlayerSrc {
  if (engine === "vidstack-hls") return buildScrapeMediaPlayerSrc(url, "hls");
  if (isDirectProgressiveTranscodePath(url))
    return buildScrapeMediaPlayerSrc(url, "mp4");
  if (
    mime === "application/dash+xml" ||
    inferScrapeStreamKind(url) === "dash"
  ) {
    return buildScrapeMediaPlayerSrc(url, "dash");
  }
  const type = mime?.split(";")[0]?.trim().toLowerCase();
  switch (type) {
    case "video/webm":
    case "video/ogg":
    case "video/mpeg":
    case "video/avi":
    case "video/3gp":
      return { src: url, type };
    default:
      return buildScrapeMediaPlayerSrc(url, "mp4");
  }
}
