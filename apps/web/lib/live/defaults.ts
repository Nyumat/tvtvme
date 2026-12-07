import {
  SAMSUNG_ANIME_STREAMS,
  samsungFeaturedRank,
} from "@/lib/live/samsung-streams";
import type { LiveChannel } from "@/lib/live/types";

export const FEATURED_CHANNEL_QUERIES = SAMSUNG_ANIME_STREAMS.map((stream) =>
  stream.name.toLowerCase(),
);

export const isFeaturedLiveChannel = (channel: Pick<LiveChannel, "id">) =>
  samsungFeaturedRank(channel) >= 0;

const featuredRankOrLast = (channel: Pick<LiveChannel, "id">) => {
  const rank = samsungFeaturedRank(channel);
  return rank < 0 ? Number.MAX_SAFE_INTEGER : rank;
};

export const sortFeaturedLiveChannelsFirst = (channels: LiveChannel[]) => {
  const featured = SAMSUNG_ANIME_STREAMS.map(() => [] as LiveChannel[]);
  const rest: LiveChannel[] = [];

  for (const channel of channels) {
    const rank = samsungFeaturedRank(channel);

    if (rank < 0) {
      rest.push(channel);
      continue;
    }

    featured[rank]?.push(channel);
  }

  return [...featured.flat(), ...rest];
};

export const pickDefaultLiveChannel = (
  channels: LiveChannel[],
): LiveChannel | null => {
  const ranked = [...channels].sort(
    (left, right) => featuredRankOrLast(left) - featuredRankOrLast(right),
  );

  return ranked.find((channel) => channel.playUrl) ?? null;
};
