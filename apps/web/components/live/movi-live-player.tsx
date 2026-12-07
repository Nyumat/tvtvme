"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type RefObject,
} from "react";

import type { LivePlaybackHandle } from "@/components/live/live-tv-player";

import { LiveTvShell } from "@/components/live/live-tv-shell";
import { useAdaptiveLiveHls } from "@/hooks/use-adaptive-live-hls";
import { buildLiveHlsConfig } from "@/lib/live/adaptive-hls";
import { ensureHevcFallback } from "@/lib/live/hevc-fallback";
import { buildLiveChannelShareUrl } from "@/lib/live/channel-slugs";
import type { LiveChannel, LiveChannelsResponse } from "@/lib/live/types";
import { loadMoviCompat } from "@/lib/player/load-player";
import { buildMoviScrapePlaybackHeaders } from "@/lib/player/movi-scrape-headers";
import {
  applyMoviSource,
  disposeMoviPlayer,
  type MoviPlayerElement,
} from "@/lib/player/player-element";
import {
  getMoviVideoElement,
  isMoviVideoPlaybackReady,
  resetMoviProgressObservation,
} from "@/lib/player/player-playback-ready";

type LiveGuideCategory = LiveChannelsResponse["categories"][number];

type MoviLivePlayerProps = {
  categories: LiveGuideCategory[];
  channels: LiveChannel[];
  channelCount?: number;
  loadingMoreChannels?: boolean;
  onRefresh: () => void;
  onSelectChannel: (channel: LiveChannel) => void;
  playbackRef: RefObject<LivePlaybackHandle | null>;
  playUrl: string | null;
  poster?: string | null;
  refreshing: boolean;
  selectedChannel: LiveChannel | null;
  selectedChannelId: string | null;
};

function MoviLiveStream({
  playUrl,
  poster,
  title,
  playerKey,
  hlsConfig,
  onPlaying,
  streamRef,
}: {
  playUrl: string;
  poster?: string | null;
  title?: string;
  playerKey: string;
  hlsConfig: ReturnType<typeof buildLiveHlsConfig>;
  onPlaying: () => void;
  streamRef: RefObject<MoviPlayerElement | null>;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<MoviPlayerElement | null>(null);
  const onPlayingRef = useRef(onPlaying);
  onPlayingRef.current = onPlaying;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return undefined;
    }

    let cancelled = false;

    void ensureHevcFallback()
      .then(() => loadMoviCompat())
      .then(() => {
        if (cancelled) {
          return;
        }

        disposeMoviPlayer(playerRef.current);
        playerRef.current = null;
        container.replaceChildren();

        const el = document.createElement("movi-player") as MoviPlayerElement;
        playerRef.current = el;
        streamRef.current = el;
        el.setAttribute("presentation", "native");
        el.setAttribute("data-movi-harness", "live");
        el.className = "nyumat-movi-live-player h-full w-full";

        const headers = buildMoviScrapePlaybackHeaders(playUrl);
        if (Object.keys(headers).length > 0) {
          el.headers = headers;
        }
        el.hlsConfig = hlsConfig;

        applyMoviSource(el, playUrl, poster, title);
        el.addEventListener("playing", () => {
          onPlayingRef.current();
        });
        el.addEventListener("loadeddata", () => {
          const video = getMoviVideoElement(el);
          if (video && isMoviVideoPlaybackReady(video)) {
            onPlayingRef.current();
          }
        });

        container.appendChild(el);
        resetMoviProgressObservation(el);
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      if (streamRef.current === playerRef.current) {
        streamRef.current = null;
      }
      disposeMoviPlayer(playerRef.current);
      if (playerRef.current) {
        resetMoviProgressObservation(playerRef.current);
      }
      playerRef.current = null;
    };
  }, [hlsConfig, playUrl, playerKey, poster, streamRef, title]);

  return <div ref={containerRef} className="h-full w-full" />;
}

export function MoviLivePlayer({
  categories,
  channels,
  channelCount,
  loadingMoreChannels = false,
  onRefresh,
  onSelectChannel,
  playbackRef,
  playUrl,
  poster,
  refreshing,
  selectedChannel,
  selectedChannelId,
}: MoviLivePlayerProps) {
  const { hlsConfig, playerKey, onPlaying } = useAdaptiveLiveHls(playUrl);
  const streamRef = useRef<MoviPlayerElement | null>(null);

  useLayoutEffect(() => {
    playbackRef.current = {
      play: () => {
        const play = streamRef.current?.play;
        if (typeof play === "function") {
          void play.call(streamRef.current).catch(() => undefined);
        }
      },
    };

    return () => {
      playbackRef.current = null;
    };
  }, [playbackRef, playUrl, playerKey]);

  const handlePlaying = useCallback(() => {
    onPlaying();
  }, [onPlaying]);

  const shareUrl = selectedChannel
    ? buildLiveChannelShareUrl(selectedChannel)
    : null;

  return (
    <LiveTvShell
      categories={categories}
      channels={channels}
      channelCount={channelCount}
      loadingMoreChannels={loadingMoreChannels}
      onRefresh={onRefresh}
      onSelectChannel={onSelectChannel}
      refreshing={refreshing}
      selectedChannel={selectedChannel}
      selectedChannelId={selectedChannelId}
      shareUrl={shareUrl}
      player={
        playUrl ? (
          <MoviLiveStream
            key={playerKey}
            streamRef={streamRef}
            playUrl={playUrl}
            poster={poster}
            title={selectedChannel?.name}
            playerKey={playerKey}
            hlsConfig={hlsConfig}
            onPlaying={handlePlaying}
          />
        ) : (
          <div className="h-full w-full bg-black" />
        )
      }
    />
  );
}
