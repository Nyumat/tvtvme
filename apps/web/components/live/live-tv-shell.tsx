"use client";

import type { ReactNode } from "react";

import { LiveProgramGuide } from "@/components/live/live-program-guide";
import { LiveNowPlayingStrip } from "@/components/live/live-now-playing-strip";
import { LiveTvGuideProvider } from "@/components/live/live-tv-guide-context";
import type { LiveChannel, LiveChannelsResponse } from "@/lib/live/types";

type LiveGuideCategory = LiveChannelsResponse["categories"][number];

export type LiveTvShellProps = {
  categories: LiveGuideCategory[];
  channels: LiveChannel[];
  channelCount?: number;
  loadingMoreChannels?: boolean;
  onRefresh: () => void;
  onSelectChannel: (channel: LiveChannel) => void;
  player: ReactNode;
  refreshing: boolean;
  selectedChannel: LiveChannel | null;
  selectedChannelId: string | null;
  shareUrl: string | null;
};

export function LiveTvShell({
  categories,
  channels,
  loadingMoreChannels = false,
  onRefresh,
  onSelectChannel,
  player,
  refreshing,
  selectedChannel,
  selectedChannelId,
  shareUrl,
}: LiveTvShellProps) {
  return (
    <LiveTvGuideProvider shareUrl={shareUrl}>
      <div className="flex h-0 min-h-0 flex-1 flex-col gap-3 overflow-hidden lg:flex-row">
        <div className="flex w-full min-h-0 max-h-full shrink-0 flex-col overflow-hidden border-x border-b border-border border-t-2 border-t-primary bg-card lg:w-[min(42vw,720px)]">
          {selectedChannel ? (
            <LiveNowPlayingStrip channel={selectedChannel} />
          ) : null}

          <div
            id="live-player"
            className="aspect-video max-h-[38vh] w-full bg-black lg:max-h-[calc(100dvh-8.5rem)]"
          >
            {player}
          </div>
        </div>
        <div className="relative h-0 min-h-0 min-w-0 flex-1 overflow-hidden lg:h-auto">
          <LiveProgramGuide
            channels={channels}
            categories={categories}
            loadingMore={loadingMoreChannels}
            refreshing={refreshing}
            onRefresh={onRefresh}
            selectedChannelId={selectedChannelId}
            onSelectChannel={onSelectChannel}
          />
        </div>
      </div>
    </LiveTvGuideProvider>
  );
}
