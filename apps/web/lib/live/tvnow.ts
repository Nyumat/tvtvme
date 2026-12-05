import { z } from "zod";

import { getUnavailableReason } from "@/lib/live/availability";
import { buildLiveChannelsResponse } from "@/lib/live/guide-utils";
import { registerOpenStreamUrl } from "@/lib/live/open-stream-registry";
import { buildLivePlayUrl } from "@/lib/live/playback";
import { liveUpstreamDispatcherInit } from "@/lib/live/upstream-dispatcher";
import type { LiveChannel, LiveChannelsResponse } from "@/lib/live/types";

export const TVNOW_ORIGIN = "https://tvnow.st";
const TVNOW_CHANNELS_API = `${TVNOW_ORIGIN}/api/channels`;
const TVNOW_FETCH_TIMEOUT_MS = 15_000;

const TVNOW_REFERER = `${TVNOW_ORIGIN}/`;

const TvnowChannelSchema = z.object({
  slug: z.string(),
  name: z.string(),
  category: z.string().optional(),
  logo: z.string().nullable().optional(),
  playback: z.string().url(),
});

const TvnowPayloadSchema = z.object({
  ok: z.literal(true),
  channels: z.array(TvnowChannelSchema),
});

const CATEGORY_MAP: Record<string, string> = {
  news: "news",
  sports: "sports",
  entertainment: "entertainment",
  movies: "movies",
  kids: "kids",
  lifestyle: "entertainment",
  all: "entertainment",
};

const titleCase = (value: string) =>
  value
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");

const resolveCategory = (raw: string | undefined) => {
  const key = raw?.trim().toLowerCase() ?? "entertainment";
  const category = CATEGORY_MAP[key] ?? "entertainment";
  return { category, categoryName: titleCase(category) };
};

const buildSearchText = (parts: Array<string | null | undefined>) =>
  parts
    .filter((part): part is string => Boolean(part))
    .join(" ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const absoluteLogoUrl = (logo: string | null | undefined) => {
  if (!logo?.trim()) {
    return null;
  }

  if (logo.startsWith("http://") || logo.startsWith("https://")) {
    return logo;
  }

  return new URL(logo, TVNOW_ORIGIN).toString();
};

const normalizeTvnowChannel = (
  channel: z.output<typeof TvnowChannelSchema>,
): LiveChannel => {
  const { category, categoryName } = resolveCategory(channel.category);
  const sourceUrl = channel.playback;

  registerOpenStreamUrl(sourceUrl, {
    referer: TVNOW_REFERER,
  });

  const unavailableReason = getUnavailableReason(sourceUrl);

  return {
    id: `tvnow-${channel.slug}`,
    name: channel.name,
    category,
    categoryName,
    country: "US",
    logoUrl: absoluteLogoUrl(channel.logo),
    playUrl:
      sourceUrl && !unavailableReason ? buildLivePlayUrl(sourceUrl) : null,
    sourceUrl,
    sourceHost: new URL(sourceUrl).hostname,
    availability: unavailableReason ? "unsupported" : "ready",
    unavailableReason,
    kind: "channel",
    startsAt: null,
    label: "TVNow",
    provider: "TVNow",
    searchText: buildSearchText([
      channel.name,
      channel.slug,
      channel.category,
      categoryName,
      "tvnow",
    ]),
  };
};

export const loadLiveChannelsFromTvnow =
  async (): Promise<LiveChannelsResponse> => {
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      TVNOW_FETCH_TIMEOUT_MS,
    );

    try {
      const response = await fetch(TVNOW_CHANNELS_API, {
        cache: "no-store",
        headers: {
          Accept: "application/json",
          Referer: TVNOW_REFERER,
        },
        signal: controller.signal,
        ...liveUpstreamDispatcherInit(),
      });

      if (!response.ok) {
        throw new Error(`TVNow channels returned ${response.status}`);
      }

      const payload = TvnowPayloadSchema.parse(await response.json());
      const channels = payload.channels
        .map(normalizeTvnowChannel)
        .sort((a, b) => a.name.localeCompare(b.name));

      return buildLiveChannelsResponse(channels, {
        guidePhase: "full",
        guideComplete: true,
      });
    } finally {
      clearTimeout(timeout);
    }
  };
