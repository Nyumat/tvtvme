"use client";

import type { PlayableManifest } from "@tvtvme/playback";
import { match } from "ts-pattern";

import dynamic from "next/dynamic";

import { useFeatureFlags } from "@/components/providers/feature-flags-provider";
import { usePlayerEngine } from "@/hooks/use-movi-preview";
import { selectPlaybackShellEngine } from "@/lib/playback/select-playback-engine";
import { manifestSessionKey } from "@/lib/playback/to-playable-manifest";
import type { PlaybackProgressKey } from "@/lib/playback/progress-storage";

const DirectPlaybackEngine = dynamic(
  () =>
    import("@/components/media/engines/direct-playback-engine").then(
      (module) => module.DirectPlaybackEngine,
    ),
  { ssr: false },
);
const MoviScrapeEngine = dynamic(
  () =>
    import("@/components/media/engines/movi-scrape-engine").then(
      (module) => module.MoviScrapeEngine,
    ),
  { ssr: false },
);
const ShakaScrapeEngine = dynamic(
  () =>
    import("@/components/media/engines/shaka-scrape-engine").then(
      (module) => module.ShakaScrapeEngine,
    ),
  { ssr: false },
);
const VidstackScrapeEngine = dynamic(
  () =>
    import("@/components/media/engines/vidstack-scrape-engine").then(
      (module) => module.VidstackScrapeEngine,
    ),
  { ssr: false },
);

export type PlaybackShellProps = {
  manifest: PlayableManifest;
  title: string;
  poster?: string | null;
  progressKey: PlaybackProgressKey;
  imdbId?: string | null;
  isTv?: boolean;
  className?: string;
  onFatalError: () => void;
  onMediaReady?: (ready: boolean) => void;
  onEnded?: () => Promise<boolean>;
  onPlaybackStallFailover?: () => void;
  onStillWaiting?: () => void;
  onRetry?: () => void;
  onNextSource?: () => void;
  resumeNonce?: number;
};

export function PlaybackShell({
  manifest,
  title,
  poster,
  progressKey,
  imdbId,
  isTv,
  className,
  onFatalError,
  onMediaReady,
  onEnded,
  onPlaybackStallFailover,
  onStillWaiting,
  onRetry,
  onNextSource,
  resumeNonce = 0,
}: PlaybackShellProps) {
  const flags = useFeatureFlags();
  const { engine: userEngine } = usePlayerEngine();
  const shellEngine = selectPlaybackShellEngine(manifest, {
    userEngine,
    dashEngine: flags.experienceDefaults.dashEngine,
  });
  const sessionKey = manifestSessionKey(manifest, progressKey);
  const engineSessionKey = `${sessionKey}:${userEngine}`;

  const sharedProps = {
    manifest,
    title,
    poster,
    progressKey,
    imdbId,
    isTv,
    className,
    onFatalError,
    onMediaReady,
    onEnded,
    onPlaybackStallFailover,
    autoPlay: true as const,
  };

  return match(shellEngine)
    .with("direct", () => (
      <DirectPlaybackEngine
        key={engineSessionKey}
        {...sharedProps}
        onRetry={onRetry}
        onNextSource={onNextSource}
      />
    ))
    .with("shaka", () => (
      <ShakaScrapeEngine key={engineSessionKey} {...sharedProps} />
    ))
    .with("movi", () => (
      <MoviScrapeEngine key={engineSessionKey} {...sharedProps} />
    ))
    .with("vidstack", () => (
      <VidstackScrapeEngine
        key={engineSessionKey}
        {...sharedProps}
        onStillWaiting={onStillWaiting}
        resumeNonce={resumeNonce}
      />
    ))
    .exhaustive();
}
