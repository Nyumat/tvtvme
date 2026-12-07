import { getUnavailableReason } from "@/lib/live/availability";
import { registerOpenStreamUrl } from "@/lib/live/open-stream-registry";
import { buildLivePlayUrl } from "@/lib/live/playback";
import type { LiveChannel } from "@/lib/live/types";

export const SAMSUNG_ANIME_STREAMS = [
  {
    id: "samsung-hunter-x-hunter",
    name: "Hunter x Hunter",
    url: "https://d190au8yjmla79.cloudfront.net/playlist.m3u8",
  },
  {
    id: "samsung-naruto",
    name: "Naruto",
    url: "https://d21vn5eki5qsdi.cloudfront.net/playlist.m3u8",
  },
  {
    id: "samsung-anime-x-hidive",
    name: "ANIME x HIDIVE",
    url: "https://d3f088nnrrvkwf.cloudfront.net/v1/amc_anime_x_hidive_1/samsungheadend_us/latest/main/hls/playlist.m3u8",
  },
  {
    id: "samsung-jojo",
    name: "JoJo's Bizarre Adventure",
    url: "https://d2kqaqstkr42e1.cloudfront.net/playlist.m3u8",
  },
  {
    id: "samsung-filmrise-anime",
    name: "FilmRise Anime",
    url: "https://dvu7aia8rjlfm.cloudfront.net/master.m3u8",
  },
  {
    id: "samsung-retrocrush",
    name: "RetroCrush",
    url: "https://d2nqmwm1ndpgi2.cloudfront.net/playlist.m3u8",
  },
] as const;

export const samsungFeaturedRank = (channel: { id: string }) =>
  SAMSUNG_ANIME_STREAMS.findIndex((stream) => stream.id === channel.id);

export const buildSamsungLiveChannels = (): LiveChannel[] =>
  SAMSUNG_ANIME_STREAMS.map((stream) => {
    registerOpenStreamUrl(stream.url);
    const unavailableReason = getUnavailableReason(stream.url);
    const hostname = new URL(stream.url).hostname;

    return {
      id: stream.id,
      name: stream.name,
      category: "anime",
      categoryName: "Anime",
      country: "US",
      logoUrl: null,
      playUrl: unavailableReason ? null : buildLivePlayUrl(stream.url),
      sourceUrl: stream.url,
      sourceHost: hostname,
      availability: unavailableReason ? "unsupported" : "ready",
      unavailableReason,
      kind: "channel",
      startsAt: null,
      label: "Samsung TV Plus",
      provider: "Samsung TV Plus",
      searchText: `${stream.name} samsung tv plus anime us`.toLowerCase(),
    };
  });
