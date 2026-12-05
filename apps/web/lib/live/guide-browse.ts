import type { LiveChannel } from "@/lib/live/types";

export type LiveBrowseSort = "schedule" | "name" | "country" | "provider";

export type LiveBrowseQuery = {
  query: string;
  category: string;
  provider: string;
  country: string;
  epgOnly: boolean;
  favoritesOnly: boolean;
  recentsOnly: boolean;
  favoriteIds: ReadonlySet<string>;
  recentIds: readonly string[];
  sort: LiveBrowseSort;
};

export const channelProvider = (channel: LiveChannel) =>
  channel.provider?.trim() || channel.label?.split(" · ")[0]?.trim() || "Open";

export const browseFacetOptions = (
  channels: LiveChannel[],
  facet: "provider" | "country",
) => {
  const counts = new Map<string, number>();

  for (const channel of channels) {
    const value =
      facet === "provider"
        ? channelProvider(channel)
        : channel.country.toUpperCase() || "Unknown";
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }

  return [...counts.entries()].sort(
    (left, right) => right[1] - left[1] || left[0].localeCompare(right[0]),
  );
};

export const filterLiveChannels = (
  channels: LiveChannel[],
  browse: LiveBrowseQuery,
) => {
  const normalized = browse.query.trim().toLowerCase();
  const recentOrder = new Map(browse.recentIds.map((id, index) => [id, index]));
  const filtered = channels.filter((channel) => {
    if (browse.category !== "all" && channel.category !== browse.category) {
      return false;
    }

    if (
      browse.provider !== "all" &&
      channelProvider(channel) !== browse.provider
    ) {
      return false;
    }

    if (
      browse.country !== "all" &&
      channel.country.toUpperCase() !== browse.country
    ) {
      return false;
    }

    if (browse.epgOnly && !channel.programs?.length) {
      return false;
    }

    if (browse.favoritesOnly && !browse.favoriteIds.has(channel.id)) {
      return false;
    }

    if (browse.recentsOnly && !recentOrder.has(channel.id)) {
      return false;
    }

    if (!normalized) {
      return true;
    }

    return (
      channel.searchText.includes(normalized) ||
      channel.name.toLowerCase().includes(normalized) ||
      channelProvider(channel).toLowerCase().includes(normalized)
    );
  });

  if (browse.recentsOnly && browse.sort === "schedule") {
    return filtered.sort(
      (left, right) =>
        (recentOrder.get(left.id) ?? 0) - (recentOrder.get(right.id) ?? 0),
    );
  }

  if (browse.sort === "schedule") {
    return filtered;
  }

  return filtered.sort((left, right) => {
    if (browse.sort === "country") {
      return (
        left.country.localeCompare(right.country) ||
        left.name.localeCompare(right.name)
      );
    }

    if (browse.sort === "provider") {
      return (
        channelProvider(left).localeCompare(channelProvider(right)) ||
        left.name.localeCompare(right.name)
      );
    }

    return left.name.localeCompare(right.name);
  });
};
