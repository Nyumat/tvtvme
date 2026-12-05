import { cache } from "react";

import { EMPTY_LIVE_GUIDE } from "@/lib/live/empty-guide";
import { loadFmhySupplementalChannels } from "@/lib/live/fmhy-providers";
import {
  buildLiveChannelsResponse,
  mergeLiveChannelGuides,
} from "@/lib/live/guide-utils";
import { loadLiveChannelsFromOpenPlaylists } from "@/lib/live/open-playlists";
import {
  fetchLiveGuideFromPreview,
  shouldUseLivePreviewUpstream,
} from "@/lib/live/preview-upstream";
import { loadLiveChannelsFromTvnow } from "@/lib/live/tvnow";
import type { LiveChannel, LiveChannelsResponse } from "@/lib/live/types";

const LIVE_CACHE_TTL_MS = 1000 * 60 * 5;
const LIVE_STALE_TTL_MS = 1000 * 60 * 60 * 6;

type CacheEntry = {
  response: LiveChannelsResponse;
  expiresAt: number;
  staleUntil: number;
};

let cachedLiveChannels: CacheEntry | null = null;
let cachedSupplementalChannels: CacheEntry | null = null;
let inFlightLiveChannels: Promise<LiveChannelsResponse> | null = null;
let inFlightBootstrapChannels: Promise<LiveChannelsResponse> | null = null;
let inFlightSupplementalChannels: Promise<LiveChannelsResponse> | null = null;

const hasReadyChannels = (guide: LiveChannelsResponse) =>
  guide.channels.some((channel) => channel.availability === "ready");

const loadOpenGuide = async (
  mode: "bootstrap" | "supplemental" | "full",
): Promise<LiveChannelsResponse> => {
  const openGuide = await loadLiveChannelsFromOpenPlaylists({
    bootstrap: mode === "bootstrap",
    supplemental: mode === "supplemental",
    // A later bootstrap must not wipe hosts a probe already proved playable.
    resetRegistry: false,
  });

  if (!hasReadyChannels(openGuide)) {
    throw new Error(`No ${mode} live channels available`);
  }

  return openGuide;
};

const mergeExtraGuides = async (
  base: LiveChannelsResponse,
): Promise<LiveChannelsResponse> => {
  const [tvnowGuide, fmhyChannels] = await Promise.all([
    loadLiveChannelsFromTvnow().catch(() => null),
    loadFmhySupplementalChannels().catch(() => [] as LiveChannel[]),
  ]);

  let merged = base;

  if (tvnowGuide && hasReadyChannels(tvnowGuide)) {
    merged = mergeLiveChannelGuides(tvnowGuide, merged);
  }

  const playableFmhy = fmhyChannels.filter(
    (channel) => channel.availability === "ready" && channel.playUrl,
  );

  if (playableFmhy.length === 0) {
    return merged;
  }

  return mergeLiveChannelGuides(
    merged,
    buildLiveChannelsResponse(playableFmhy),
  );
};

const loadLiveChannels = async (
  mode: "bootstrap" | "supplemental" | "full" = "full",
): Promise<LiveChannelsResponse> => {
  if (shouldUseLivePreviewUpstream()) {
    const guide = await fetchLiveGuideFromPreview();
    return {
      ...guide,
      guidePhase: "full",
      guideComplete: true,
    };
  }

  if (mode === "bootstrap") {
    return loadOpenGuide("bootstrap");
  }

  if (mode === "supplemental") {
    const openGuide = await loadOpenGuide("supplemental");
    const merged = await mergeExtraGuides(openGuide);
    return {
      ...merged,
      guidePhase: "supplemental",
      guideComplete: true,
    };
  }

  const openGuide = await loadOpenGuide("full");
  const merged = await mergeExtraGuides(openGuide);

  return {
    ...merged,
    guidePhase: "full",
    guideComplete: true,
  };
};

const readCachedLiveChannels = (now = Date.now()) => {
  if (cachedLiveChannels && cachedLiveChannels.expiresAt > now) {
    return cachedLiveChannels.response;
  }

  return null;
};

const readStaleLiveChannels = (now = Date.now()) => {
  if (cachedLiveChannels && cachedLiveChannels.staleUntil > now) {
    return cachedLiveChannels.response;
  }

  return null;
};

const resolveLiveChannelsFallback = () =>
  readStaleLiveChannels() ?? EMPTY_LIVE_GUIDE;

type LiveGuideMode = "bootstrap" | "supplemental" | "full";

const fetchAndCacheLiveChannels = async (
  mode: LiveGuideMode = "full",
): Promise<LiveChannelsResponse> => {
  try {
    const response = await loadLiveChannels(mode);
    const entry = {
      response,
      expiresAt: Date.now() + LIVE_CACHE_TTL_MS,
      staleUntil: Date.now() + LIVE_STALE_TTL_MS,
    };

    if (mode === "full" && response.guideComplete !== false) {
      cachedLiveChannels = entry;
    }

    if (mode === "supplemental" && response.channels.length > 0) {
      cachedSupplementalChannels = entry;
    }

    return response;
  } catch (error) {
    console.error("Failed to load live channels:", error);

    if (mode === "bootstrap" || mode === "supplemental") {
      throw error;
    }

    return resolveLiveChannelsFallback();
  }
};

export const getLiveChannels = cache(
  async (mode: LiveGuideMode = "full"): Promise<LiveChannelsResponse> => {
    if (mode === "full") {
      const fresh = readCachedLiveChannels();

      if (fresh) {
        return {
          ...fresh,
          guidePhase: "full",
          guideComplete: true,
        };
      }
    }

    if (mode === "bootstrap") {
      if (!inFlightBootstrapChannels) {
        inFlightBootstrapChannels = fetchAndCacheLiveChannels(
          "bootstrap",
        ).finally(() => {
          inFlightBootstrapChannels = null;
        });
      }

      return inFlightBootstrapChannels;
    }

    if (mode === "supplemental") {
      if (
        cachedSupplementalChannels &&
        cachedSupplementalChannels.expiresAt > Date.now()
      ) {
        return cachedSupplementalChannels.response;
      }

      if (!inFlightSupplementalChannels) {
        inFlightSupplementalChannels = fetchAndCacheLiveChannels(
          "supplemental",
        ).finally(() => {
          inFlightSupplementalChannels = null;
        });
      }

      return inFlightSupplementalChannels;
    }

    if (!inFlightLiveChannels) {
      inFlightLiveChannels = fetchAndCacheLiveChannels("full").finally(() => {
        inFlightLiveChannels = null;
      });
    }

    try {
      return await inFlightLiveChannels;
    } catch (error) {
      console.error("Live channel request failed:", error);
      return resolveLiveChannelsFallback();
    }
  },
);
