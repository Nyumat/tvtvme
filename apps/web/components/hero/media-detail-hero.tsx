"use client";

import { WatchlistItem } from "@/lib/domain/watchlist";
import { Episode, MediaItem } from "@/lib/domain/typings";
import { usePlayIntentDirectPlaybackWarmup } from "@/components/media/direct-playback-warmup";
import { useHeroScrapePlayback } from "@/hooks/use-hero-scrape-playback";
import { useMediaHero } from "@/hooks/useMediaHero";
import { useFeatureFlags } from "@/components/providers/feature-flags-provider";
import { useAppSettingsStore } from "@/lib/stores/app-settings-store";
import { useEpisodeStore } from "@/lib/stores/episode-store";
import { useRootTrailerAudioStore } from "@/lib/stores/root-trailer-audio-store";
import Script from "next/script";
import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { HeroBackground } from "./hero-background";
import { ScrapeChromeProvider } from "./scrape-chrome-context";
import { HeroContent } from "./hero-content";
import { HeroMediaOverlay } from "./hero-overlay";
import { HeroPagination } from "./hero-static";
import { MediaViewTransition } from "@/components/view-transitions/media-view-transition";
import { DetailPageLoading } from "@/components/layout/page-loading/detail-page-loading";
import { getMediaViewTransitionName } from "@/hooks/use-media-view-transition-name";
import { usePathname } from "next/navigation";
import type { TvHeroEpisodeData } from "./types";

interface MediaDetailHeroProps {
  media: MediaItem[];
  noSlide?: boolean;
  isWatch?: boolean;
  mediaType?: "tv" | "movie";
  isUpcoming?: boolean;
  anilistId?: number | null | undefined;
  watchlistItem?: WatchlistItem | null;
  watchlistResolved?: boolean;
  initialEpisode?: Episode | null;
  initialSeasonNumber?: number | null;
  tvHeroEpisodeData?: TvHeroEpisodeData | null;
}

function MediaDetailHeroInner({
  media,
  noSlide,
  isWatch = false,
  mediaType: passedMediaType,
  isUpcoming = false,
  anilistId,
  watchlistItem,
  watchlistResolved = true,
  initialEpisode,
  initialSeasonNumber,
}: MediaDetailHeroProps) {
  const [isHeroHovered, setIsHeroHovered] = useState(false);
  const [isAmbientMuted, setIsAmbientMuted] = useState(false);
  const [showAmbientAudioHint, setShowAmbientAudioHint] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const peekTrailerActive = useRootTrailerAudioStore(
    (state) => state.peekTrailerActive,
  );
  const disableHeroTrailers = useAppSettingsStore(
    (state) => state.disableHeroTrailers,
  );
  const flags = useFeatureFlags();
  const effectiveAmbientMuted = isAmbientMuted || peekTrailerActive;
  const [supportsExpandedHero, setSupportsExpandedHero] = useState(false);
  const hoverCollapseTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const scrapePlaybackRef = useRef<ReturnType<
    typeof useHeroScrapePlayback
  > | null>(null);
  const { warmPlayback, preloadLink } = usePlayIntentDirectPlaybackWarmup();

  const notifyPlaybackStart = useCallback(() => {
    warmPlayback();
    scrapePlaybackRef.current?.onPlaybackStart();
  }, [warmPlayback]);

  const notifyPlaybackStop = useCallback(() => {
    scrapePlaybackRef.current?.onPlaybackStop();
  }, []);

  const {
    currentItemIndex,
    isPlayingVideo,
    isPlayingTrailer,
    youtubePlayer,
    currentItem,
    controls,
    mediaType,
    handleWatch,
    handlePlayTrailer,
    handleTrailerEnded,
    setYoutubePlayer,
    canPlayTrailer,
    trailerVideos,
    youtubeTrailerKey,
    imdbMp4Url,
    imdbHlsUrl,
    handleImdbStreamError,
    isImdbTrailerLoading,
  } = useMediaHero({
    media,
    noSlide,
    isWatch,
    passedMediaType,
    anilistId,
    watchlistItem,
    watchlistResolved,
    onPlaybackStart: notifyPlaybackStart,
    onPlaybackStop: notifyPlaybackStop,
  });

  const heroMedia = (currentItem ?? media[0]) as MediaItem;
  const pathname = usePathname();
  const mediaTransitionName = getMediaViewTransitionName(pathname);

  const scrapePlayback = useHeroScrapePlayback({
    media: heroMedia,
    mediaType,
    isPlayingVideo,
  });
  scrapePlaybackRef.current = scrapePlayback;

  useLayoutEffect(() => {
    const contentIdStr = String(currentItem?.id ?? "");
    const storeState = useEpisodeStore.getState();

    if (mediaType !== "tv") {
      storeState.clearSelectedEpisode();
      return;
    }

    if (storeState.tvShowId && storeState.tvShowId !== contentIdStr) {
      storeState.clearSelectedEpisode();
    }
  }, [currentItem?.id, mediaType]);

  const hasAmbientSource = Boolean(imdbMp4Url || imdbHlsUrl);
  const showAmbientMuteButton =
    !isPlayingTrailer &&
    !isPlayingVideo &&
    hasAmbientSource &&
    !disableHeroTrailers &&
    !flags.staticHeroBackdrops &&
    !prefersReducedMotion;

  useEffect(() => {
    if (!showAmbientMuteButton) {
      setShowAmbientAudioHint(false);
    }
  }, [showAmbientMuteButton]);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setPrefersReducedMotion(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  const handleDetailsMouseEnter = () => {
    if (hoverCollapseTimeoutRef.current) {
      clearTimeout(hoverCollapseTimeoutRef.current);
      hoverCollapseTimeoutRef.current = null;
    }
    setIsHeroHovered(true);
  };

  const handleDetailsMouseLeave = () => {
    if (hoverCollapseTimeoutRef.current) {
      clearTimeout(hoverCollapseTimeoutRef.current);
    }
    hoverCollapseTimeoutRef.current = setTimeout(() => {
      setIsHeroHovered(false);
      hoverCollapseTimeoutRef.current = null;
    }, 3000);
  };

  useEffect(() => {
    const heroExpansionQuery = window.matchMedia("(min-width: 768px)");
    const syncHeroExpansionSupport = () => {
      setSupportsExpandedHero(heroExpansionQuery.matches);
      if (!heroExpansionQuery.matches) {
        setIsHeroHovered(false);
      }
    };

    syncHeroExpansionSupport();
    heroExpansionQuery.addEventListener("change", syncHeroExpansionSupport);

    return () => {
      if (hoverCollapseTimeoutRef.current) {
        clearTimeout(hoverCollapseTimeoutRef.current);
      }
      heroExpansionQuery.removeEventListener(
        "change",
        syncHeroExpansionSupport,
      );
    };
  }, []);

  if (!currentItem) {
    return null;
  }

  return (
    <ScrapeChromeProvider chrome={scrapePlayback.scrapeChrome}>
      {preloadLink}
      <div className="relative h-[100svh] min-h-[34rem] overflow-hidden bg-black">
        <Script
          src="https://www.youtube.com/iframe_api"
          strategy="lazyOnload"
        />

        <MediaViewTransition
          name={mediaTransitionName}
          className="absolute inset-0"
        >
          <HeroBackground
            key={currentItem.id}
            media={currentItem}
            mediaType={mediaType}
            isPlayingVideo={isPlayingVideo}
            isPlayingTrailer={isPlayingTrailer}
            controls={controls}
            onTrailerEnded={handleTrailerEnded}
            youtubePlayer={youtubePlayer}
            setYoutubePlayer={setYoutubePlayer}
            anilistId={anilistId}
            scrapePlayback={scrapePlayback}
            trailerVideos={trailerVideos}
            youtubeTrailerKey={youtubeTrailerKey}
            imdbMp4Url={imdbMp4Url}
            imdbHlsUrl={imdbHlsUrl}
            handleImdbStreamError={handleImdbStreamError}
            isImdbTrailerLoading={isImdbTrailerLoading}
            isAmbientMuted={effectiveAmbientMuted}
            onAmbientAutoplayBlocked={() => {
              if (!hasAmbientSource) {
                return;
              }
              setIsAmbientMuted(true);
              setShowAmbientAudioHint(true);
            }}
          />

          {!isPlayingVideo && !isPlayingTrailer ? <HeroMediaOverlay /> : null}
        </MediaViewTransition>

        <HeroContent
          key={`${currentItem.id}-${mediaType ?? "unknown"}`}
          media={currentItem}
          mediaType={mediaType}
          isWatch={isWatch}
          isPlayingVideo={isPlayingVideo}
          isPlayingTrailer={isPlayingTrailer}
          handleWatch={handleWatch}
          handlePlayTrailer={handlePlayTrailer}
          handleTrailerEnded={handleTrailerEnded}
          youtubePlayer={youtubePlayer}
          setYoutubePlayer={setYoutubePlayer}
          isUpcoming={isUpcoming}
          watchlistItem={watchlistItem}
          initialEpisode={initialEpisode}
          initialSeasonNumber={initialSeasonNumber}
          anilistId={anilistId}
          canPlayTrailer={canPlayTrailer}
          showAmbientMuteButton={showAmbientMuteButton}
          showAmbientAudioHint={showAmbientMuteButton && showAmbientAudioHint}
          isAmbientMuted={effectiveAmbientMuted}
          onToggleAmbientMute={() => {
            setShowAmbientAudioHint(false);
            setIsAmbientMuted((prev) => !prev);
          }}
          isHeroHovered={supportsExpandedHero && isHeroHovered}
          onDetailsMouseEnter={handleDetailsMouseEnter}
          onDetailsMouseLeave={handleDetailsMouseLeave}
        />

        {!noSlide && !isPlayingVideo && !isWatch && media.length > 1 && (
          <HeroPagination items={media} currentIndex={currentItemIndex} />
        )}
      </div>
    </ScrapeChromeProvider>
  );
}

const MediaDetailHeroFallback = () => <DetailPageLoading />;

export function MediaDetailHero(props: MediaDetailHeroProps) {
  return (
    <Suspense fallback={<MediaDetailHeroFallback />}>
      <MediaDetailHeroInner {...props} />
    </Suspense>
  );
}
