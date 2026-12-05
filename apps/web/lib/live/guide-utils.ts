import { slugifyChannelName } from "@/lib/live/channel-slugs";
import { sortFeaturedLiveChannelsFirst } from "@/lib/live/defaults";
import type { LiveChannel, LiveChannelsResponse } from "@/lib/live/types";

const ANIMEX_HIDIVE_SLUG = "animexhidive";

const isAnimeXHidiveChannel = (channel: LiveChannel) =>
  slugifyChannelName(channel.name) === ANIMEX_HIDIVE_SLUG;

const isPlutoChannel = (channel: LiveChannel) =>
  channel.id.startsWith("open-pluto-");

const buildCategoryOptions = (channels: LiveChannel[]) => {
  const counts = new Map<string, { name: string; count: number }>();

  for (const channel of channels) {
    const existing = counts.get(channel.category);
    counts.set(channel.category, {
      name: channel.categoryName,
      count: (existing?.count ?? 0) + 1,
    });
  }

  return [...counts.entries()]
    .map(([id, value]) => ({ id, ...value }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
};

const preferChannel = (left: LiveChannel, right: LiveChannel) => {
  if (right.programs?.length && !left.programs?.length) return right;
  if (left.programs?.length && !right.programs?.length) return left;
  if (left.logoUrl && !right.logoUrl) {
    return left;
  }

  if (right.logoUrl && !left.logoUrl) {
    return right;
  }

  return left;
};

export const isPlayableLiveChannel = (channel: LiveChannel) =>
  channel.availability === "ready" && Boolean(channel.playUrl);

export const filterPlayableLiveChannels = (channels: LiveChannel[]) =>
  channels.filter(isPlayableLiveChannel);

export const toPlayableLiveGuide = (
  guide: LiveChannelsResponse,
): LiveChannelsResponse =>
  buildLiveChannelsResponse(filterPlayableLiveChannels(guide.channels), {
    guidePhase: guide.guidePhase,
    guideComplete: guide.guideComplete,
  });

export const dedupeLiveChannels = (channels: LiveChannel[]) => {
  const bySourceUrl = new Map<string, LiveChannel>();
  const byId = new Map<string, LiveChannel>();

  for (const channel of channels) {
    const sourceKey = channel.sourceUrl ?? channel.id;
    const existingBySource = bySourceUrl.get(sourceKey);
    bySourceUrl.set(
      sourceKey,
      existingBySource ? preferChannel(existingBySource, channel) : channel,
    );
  }

  for (const channel of bySourceUrl.values()) {
    // Incoming guide data owns the latest stream URL, even if schedule loading failed.
    byId.set(channel.id, channel);
  }

  const hidiveChannels = [...byId.values()].filter(isAnimeXHidiveChannel);
  const preferredHidive =
    hidiveChannels.find((channel) => channel.programs?.length) ??
    hidiveChannels.find(isPlutoChannel) ??
    hidiveChannels[0];

  const dedupedChannels = [...byId.values()].filter((channel) => {
    if (!isAnimeXHidiveChannel(channel)) {
      return true;
    }

    return preferredHidive ? channel.id === preferredHidive.id : true;
  });

  return sortFeaturedLiveChannelsFirst(
    dedupedChannels.sort((a, b) => a.name.localeCompare(b.name)),
  );
};

export const buildLiveChannelsResponse = (
  channels: LiveChannel[],
  options?: {
    guidePhase?: LiveChannelsResponse["guidePhase"];
    guideComplete?: boolean;
  },
): LiveChannelsResponse => {
  const ready = channels.filter(
    (channel) => channel.availability === "ready",
  ).length;

  return {
    version: 1,
    updatedAt: Date.now(),
    channels,
    categories: buildCategoryOptions(channels),
    totals: {
      channels: channels.length,
      ready,
      unsupported: channels.length - ready,
    },
    guidePhase: options?.guidePhase,
    guideComplete: options?.guideComplete,
  };
};

const GENERIC_GUIDE_NAMES = new Set(["tv", "hd", "sd", "channel", "live"]);

export const normalizeGuideName = (value: string) =>
  value
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b(?:720p|1080p|480p|2160p|432p|4k|fhd|uhd|hd|sd)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const scheduleSignature = (programs: NonNullable<LiveChannel["programs"]>) =>
  `${programs.length}|${programs[0]?.startsAt ?? ""}|${programs[0]?.title ?? ""}|${programs.at(-1)?.startsAt ?? ""}`;

export const fillProgramsByUniqueName = (channels: LiveChannel[]) => {
  const index = new Map<
    string,
    { programs: NonNullable<LiveChannel["programs"]>; signature: string } | null
  >();

  for (const channel of channels) {
    const programs = channel.programs;

    if (!programs?.length) {
      continue;
    }

    const key = normalizeGuideName(channel.name);

    if (key.length < 3 || GENERIC_GUIDE_NAMES.has(key)) {
      continue;
    }

    const signature = scheduleSignature(programs);
    const existing = index.get(key);

    if (existing === undefined) {
      index.set(key, { programs, signature });
      continue;
    }

    if (existing && existing.signature !== signature) {
      index.set(key, null);
    }
  }

  return channels.map((channel) => {
    if (channel.programs?.length) {
      return channel;
    }

    const match = index.get(normalizeGuideName(channel.name));

    if (!match?.programs.length) {
      return channel;
    }

    return { ...channel, programs: match.programs };
  });
};

export const mergeLiveChannelGuides = (
  current: LiveChannelsResponse,
  incoming: LiveChannelsResponse,
): LiveChannelsResponse => {
  const channels = fillProgramsByUniqueName(
    dedupeLiveChannels([...current.channels, ...incoming.channels]),
  );

  return buildLiveChannelsResponse(channels, {
    guidePhase: "full",
    guideComplete: incoming.guideComplete ?? true,
  });
};
