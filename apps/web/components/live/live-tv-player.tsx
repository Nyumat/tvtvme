"use client";

import dynamic from "next/dynamic";
import {
  isHLSProvider,
  MediaAnnouncer,
  MediaPlayer,
  type MediaPlayerInstance,
  MediaProvider,
  Poster,
  type MediaProviderAdapter,
} from "@vidstack/react";
import Hls from "hls.js";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

import { LiveTvShell } from "@/components/live/live-tv-shell";
import { LiveVideoLayout } from "@/components/live/live-video-layout";
import { useAdaptiveLiveHls } from "@/hooks/use-adaptive-live-hls";
import { useMoviPreview } from "@/hooks/use-movi-preview";
import { mergeScrapeHlsClientAuthConfig } from "@/lib/api/scrape-hls-client-auth";
import { buildLiveHlsConfig } from "@/lib/live/adaptive-hls";
import { buildLiveChannelShareUrl } from "@/lib/live/channel-slugs";
import { ensureHevcFallback } from "@/lib/live/hevc-fallback";
import type { LiveChannel, LiveChannelsResponse } from "@/lib/live/types";

import "./live-hls-player.css";

const MoviLivePlayer = dynamic(
  () =>
    import("@/components/live/movi-live-player").then(
      (module) => module.MoviLivePlayer,
    ),
  { ssr: false, loading: () => null },
);

type LiveGuideCategory = LiveChannelsResponse["categories"][number];

export type LivePlaybackHandle = {
  play: () => void;
};

type LiveTvPlayerProps = {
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

const configureHlsProvider = (
  provider: MediaProviderAdapter | null,
  config: ReturnType<typeof buildLiveHlsConfig>,
) => {
  if (!provider || !isHLSProvider(provider)) {
    return;
  }

  provider.library = Hls;
  provider.config = mergeScrapeHlsClientAuthConfig(config);
};

const useHevcFallbackReady = () => {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let live = true;

    void ensureHevcFallback().finally(() => {
      if (live) {
        setReady(true);
      }
    });

    return () => {
      live = false;
    };
  }, []);

  return ready;
};

export function LiveTvPlayer(props: LiveTvPlayerProps) {
  const moviPreview = useMoviPreview();
  const hevcReady = useHevcFallbackReady();

  if (!hevcReady) {
    return (
      <LiveTvShell
        categories={props.categories}
        channels={props.channels}
        channelCount={props.channelCount}
        loadingMoreChannels={props.loadingMoreChannels}
        onRefresh={props.onRefresh}
        onSelectChannel={props.onSelectChannel}
        refreshing={props.refreshing}
        selectedChannel={props.selectedChannel}
        selectedChannelId={props.selectedChannelId}
        shareUrl={
          props.selectedChannel
            ? buildLiveChannelShareUrl(props.selectedChannel)
            : null
        }
        player={<div className="h-full w-full bg-black" />}
      />
    );
  }

  if (moviPreview) {
    return <MoviLivePlayer {...props} />;
  }

  return <VidstackLiveTvPlayer {...props} />;
}

function VidstackLiveTvPlayer({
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
}: LiveTvPlayerProps) {
  const { hlsConfig, playerKey, onHlsError, onPlaying } =
    useAdaptiveLiveHls(playUrl);
  const mediaRef = useRef<MediaPlayerInstance | null>(null);
  const detachHevcRef = useRef<(() => void) | null>(null);
  const hevcGenerationRef = useRef(0);

  useEffect(
    () => () => {
      hevcGenerationRef.current += 1;
      detachHevcRef.current?.();
      detachHevcRef.current = null;
    },
    [],
  );

  useLayoutEffect(() => {
    playbackRef.current = {
      play: () => {
        void mediaRef.current?.play().catch(() => undefined);
      },
    };

    return () => {
      playbackRef.current = null;
    };
  }, [playbackRef, playUrl, playerKey]);

  const handleProviderChange = useCallback(
    (provider: MediaProviderAdapter | null) => {
      configureHlsProvider(provider, hlsConfig);
    },
    [hlsConfig],
  );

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
          <MediaPlayer
            key={playerKey}
            ref={mediaRef}
            className="nyumat-live-player h-full w-full"
            src={playUrl}
            title={selectedChannel?.name}
            poster={poster ?? undefined}
            streamType="live"
            autoPlay
            playsInline
            load="eager"
            logLevel="silent"
            onHlsError={onHlsError}
            onHlsInstance={(instance) => {
              // Vidstack passes the hls.js instance itself, not the DOM event.
              const generation = hevcGenerationRef.current + 1;
              hevcGenerationRef.current = generation;
              detachHevcRef.current?.();
              detachHevcRef.current = null;
              void ensureHevcFallback().then((handle) => {
                if (hevcGenerationRef.current !== generation) {
                  return;
                }
                detachHevcRef.current =
                  handle?.attachComputeAware(instance) ?? null;
              });
            }}
            onPlaying={onPlaying}
            onProviderChange={handleProviderChange}
          >
            <MediaProvider />
            <MediaAnnouncer />
            <Poster className="vds-poster" alt="" />
            <LiveVideoLayout />
          </MediaPlayer>
        ) : (
          <div className="h-full w-full bg-black" />
        )
      }
    />
  );
}
