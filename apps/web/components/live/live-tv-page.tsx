"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";

import {
  LiveTvPlayer,
  type LivePlaybackHandle,
} from "@/components/live/live-tv-player";
import {
  getChannelShareSlug,
  resolveChannelFromSlug,
} from "@/lib/live/channel-slugs";
import { pickDefaultLiveChannel } from "@/lib/live/defaults";
import {
  mergeLiveChannelGuides,
  toPlayableLiveGuide,
} from "@/lib/live/guide-utils";
import type { LiveChannel, LiveChannelsResponse } from "@/lib/live/types";

const DEFAULT_DOCUMENT_TITLE = "Live TV | tvtvme";

type LiveTvPageProps = {
  initialGuide: LiveChannelsResponse;
  initialChannelSlug?: string | null;
};

const resolveInitialChannelId = (
  guide: LiveChannelsResponse,
  initialChannelSlug?: string | null,
) => {
  if (initialChannelSlug) {
    const resolved = resolveChannelFromSlug(initialChannelSlug, guide.channels);

    if (resolved?.playUrl) {
      return resolved.id;
    }
  }

  return pickDefaultLiveChannel(guide.channels)?.id ?? null;
};

const fetchLiveGuide = async (
  mode: "bootstrap" | "supplemental" | "full",
  options?: { reload?: boolean },
) => {
  const url =
    mode === "bootstrap"
      ? "/api/live/channels?bootstrap=1"
      : mode === "supplemental"
        ? "/api/live/channels?supplemental=1"
        : "/api/live/channels";
  const response = await fetch(
    url,
    options?.reload ? { cache: "reload" } : undefined,
  );

  if (!response.ok) {
    throw new Error(`Live guide returned ${response.status}`);
  }

  const guide = (await response.json()) as LiveChannelsResponse;

  if (guide.channels.length === 0) {
    throw new Error("Live guide returned no channels");
  }

  return guide;
};

const replaceLiveChannelUrl = (slug: string) => {
  const url = `/live?ch=${encodeURIComponent(slug)}`;
  window.history.replaceState(window.history.state, "", url);
};

export function LiveTvPage({
  initialGuide,
  initialChannelSlug = null,
}: LiveTvPageProps) {
  const initialChannelSlugRef = useRef(initialChannelSlug);
  const hasSsrGuide = initialGuide.channels.length > 0;
  const [guide, setGuide] = useState(initialGuide);
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(
    () => resolveInitialChannelId(initialGuide, initialChannelSlug),
  );
  const [loadingGuide, setLoadingGuide] = useState(!hasSsrGuide);
  const [loadingMoreChannels, setLoadingMoreChannels] = useState(false);
  const [guideError, setGuideError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const playbackRef = useRef<LivePlaybackHandle | null>(null);
  const fullGuideLoadedRef = useRef(
    hasSsrGuide && initialGuide.guideComplete !== false,
  );

  const playableGuide = useMemo(() => toPlayableLiveGuide(guide), [guide]);

  const selectedChannel = useMemo(
    () =>
      playableGuide.channels.find(
        (channel) => channel.id === selectedChannelId,
      ) ?? pickDefaultLiveChannel(playableGuide.channels),
    [playableGuide.channels, selectedChannelId],
  );

  useEffect(() => {
    document.title = selectedChannel
      ? `${selectedChannel.name} Live | tvtvme`
      : DEFAULT_DOCUMENT_TITLE;
  }, [selectedChannel]);

  const applyGuide = useCallback(
    (nextGuide: LiveChannelsResponse, merge = false) => {
      setGuide((currentGuide) => {
        const resolvedGuide = merge
          ? mergeLiveChannelGuides(currentGuide, nextGuide)
          : nextGuide;

        setSelectedChannelId((currentId) => {
          if (
            currentId &&
            resolvedGuide.channels.some((channel) => channel.id === currentId)
          ) {
            return currentId;
          }

          return resolveInitialChannelId(
            resolvedGuide,
            initialChannelSlugRef.current,
          );
        });

        return resolvedGuide;
      });
      setGuideError(false);
    },
    [],
  );

  const loadSupplementalGuide = useCallback(
    async (reload = false) => {
      const load = (forceReload: boolean) =>
        fetchLiveGuide("supplemental", { reload: forceReload });

      let supplementalGuide: LiveChannelsResponse;

      try {
        supplementalGuide = await load(reload);
      } catch {
        supplementalGuide = await load(true);
      }

      applyGuide(supplementalGuide, true);
      fullGuideLoadedRef.current = true;
    },
    [applyGuide],
  );

  useEffect(() => {
    let cancelled = false;

    const loadGuide = async () => {
      if (hasSsrGuide) {
        if (initialGuide.guideComplete === false) {
          setLoadingMoreChannels(true);

          try {
            await loadSupplementalGuide();
          } catch {
            void 0;
          } finally {
            if (!cancelled) {
              setLoadingMoreChannels(false);
            }
          }
        }

        return;
      }

      setLoadingGuide(true);
      fullGuideLoadedRef.current = false;

      try {
        const bootstrapGuide = await fetchLiveGuide("bootstrap");
        if (cancelled) {
          return;
        }

        applyGuide(bootstrapGuide);

        if (bootstrapGuide.guideComplete === false) {
          setLoadingMoreChannels(true);

          try {
            await loadSupplementalGuide();
          } catch {
            void 0;
          } finally {
            if (!cancelled) {
              setLoadingMoreChannels(false);
            }
          }
        } else {
          fullGuideLoadedRef.current = true;
        }
      } catch {
        if (cancelled) {
          return;
        }

        try {
          await loadSupplementalGuide();
        } catch {
          try {
            await fetchLiveGuide("full").then((nextGuide) =>
              applyGuide(nextGuide),
            );
          } catch {
            if (!cancelled) {
              setGuideError(true);
            }
          }
        }
      } finally {
        if (!cancelled) {
          setLoadingGuide(false);
          setLoadingMoreChannels(false);
        }
      }
    };

    void loadGuide();

    return () => {
      cancelled = true;
    };
  }, [
    applyGuide,
    hasSsrGuide,
    initialGuide.guideComplete,
    loadSupplementalGuide,
  ]);

  const refreshGuide = useCallback(async () => {
    setRefreshing(true);
    fullGuideLoadedRef.current = false;

    try {
      const bootstrapGuide = await fetchLiveGuide("bootstrap", {
        reload: true,
      });
      applyGuide(bootstrapGuide);

      if (bootstrapGuide.guideComplete === false) {
        setLoadingMoreChannels(true);
        await loadSupplementalGuide(true);
      } else {
        fullGuideLoadedRef.current = true;
      }
    } catch {
      try {
        const fullGuide = await fetchLiveGuide("full", { reload: true });
        applyGuide(fullGuide);
      } catch {
        setGuideError(true);
      }
    } finally {
      setRefreshing(false);
      setLoadingMoreChannels(false);
    }
  }, [applyGuide, loadSupplementalGuide]);

  const selectChannel = (channel: LiveChannel) => {
    if (!channel.playUrl) {
      return;
    }

    flushSync(() => {
      setSelectedChannelId(channel.id);
    });
    replaceLiveChannelUrl(getChannelShareSlug(channel));
    playbackRef.current?.play();
    document.getElementById("live-player")?.scrollIntoView({
      block: "nearest",
    });
  };

  return (
    <div className="flex h-0 min-h-0 w-full flex-1 flex-col overflow-hidden px-3 pb-3 md:px-4">
      {loadingGuide ? (
        <LiveGuideLoadingState />
      ) : guideError ? (
        <LiveGuideErrorState onRetry={refreshGuide} retrying={refreshing} />
      ) : (
        <LiveTvPlayer
          categories={playableGuide.categories}
          channels={playableGuide.channels}
          channelCount={playableGuide.channels.length}
          loadingMoreChannels={loadingMoreChannels}
          onRefresh={refreshGuide}
          onSelectChannel={selectChannel}
          playbackRef={playbackRef}
          playUrl={selectedChannel?.playUrl ?? null}
          poster={selectedChannel?.logoUrl}
          refreshing={refreshing}
          selectedChannel={selectedChannel}
          selectedChannelId={selectedChannelId}
        />
      )}
    </div>
  );
}

function LiveGuideLoadingState() {
  return (
    <div
      className="flex h-full min-h-48 items-center justify-center bg-black text-sm text-muted-foreground"
      role="status"
    >
      Loading
    </div>
  );
}

function LiveGuideErrorState({
  onRetry,
  retrying,
}: {
  onRetry: () => void;
  retrying: boolean;
}) {
  return (
    <div className="overflow-hidden border-x border-b border-border border-t-2 border-t-primary bg-card p-8 text-center">
      <p className="text-sm text-muted-foreground">Couldn't load channels.</p>
      <button
        type="button"
        className="mt-4 rounded-[2px] bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
        disabled={retrying}
        onClick={onRetry}
      >
        {retrying ? "Retrying..." : "Try again"}
      </button>
    </div>
  );
}
