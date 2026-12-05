import { z } from "zod";

import { getUnavailableReason } from "@/lib/live/availability";
import { isPlayableM3uStreamUrl } from "@/lib/live/m3u-parser";
import { registerOpenStreamUrl } from "@/lib/live/open-stream-registry";
import { buildLivePlayUrl } from "@/lib/live/playback";
import { liveUpstreamDispatcherInit } from "@/lib/live/upstream-dispatcher";
import type { LiveChannel } from "@/lib/live/types";

const FETCH_TIMEOUT_MS = 20_000;

const JEST_URL = "https://tvdata.jest.one";
const FAMELACK_US_URL = "https://data.famelack.com/tv/countries/us.json";
const FAMELACK_CA_URL = "https://data.famelack.com/tv/countries/ca.json";
const SHOWROOM_URL = "https://www.showroom-live.com/api/live/onlives";
const TV_EXPLORER_URL = "https://tvexplorer.live/project/data/channels.json";

const BLOCKED_HOSTS = new Set([
  "www.youtube.com",
  "youtube.com",
  "youtu.be",
  "www.twitch.tv",
  "twitch.tv",
]);

const CATEGORY_NAMES: Record<string, string> = {
  entertainment: "Entertainment",
  news: "News",
  sports: "Sports",
};

const JestChannelSchema = z.object({
  id: z.string(),
  name: z.string(),
  country: z.string().optional(),
  src: z.string(),
  thumbnailUrl: z.string().optional(),
});

const FamelackChannelSchema = z.object({
  nanoid: z.string(),
  name: z.string(),
  country: z.string().optional(),
  isGeoBlocked: z.boolean().optional(),
  sources: z
    .object({
      streams: z.array(z.unknown()).optional(),
    })
    .optional(),
});

const ShowroomStreamSchema = z.object({
  url: z.string(),
  is_default: z.boolean().optional(),
  quality: z.number().optional(),
  type: z.string().optional(),
});

const ShowroomLiveSchema = z.object({
  room_id: z.number(),
  main_name: z.string().optional(),
  room_url_key: z.string().optional(),
  image: z.string().optional(),
  streaming_url_list: z.array(ShowroomStreamSchema).optional(),
});

const slugify = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const buildSearchText = (parts: Array<string | null | undefined>) =>
  parts
    .filter((part): part is string => Boolean(part))
    .join(" ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const isDirectHlsUrl = (url: string) => {
  if (isPlayableM3uStreamUrl(url)) {
    return true;
  }

  try {
    const parsed = new URL(url);

    if (parsed.protocol !== "https:" || BLOCKED_HOSTS.has(parsed.hostname)) {
      return false;
    }

    // ABC News publishes the master playlist as `/index` with no extension.
    return /\/index$/i.test(parsed.pathname);
  } catch {
    return false;
  }
};

const httpsLogo = (value: string | null | undefined) => {
  if (!value) {
    return null;
  }

  if (value.startsWith("https://")) {
    return value;
  }

  if (value.startsWith("//")) {
    return `https:${value}`;
  }

  return null;
};

const toLiveChannel = (input: {
  id: string;
  name: string;
  provider: string;
  country: string;
  category: string;
  logoUrl?: string | null;
  sourceUrl: string;
  referer?: string;
  userAgent?: string;
  label?: string;
}): LiveChannel | null => {
  if (!isDirectHlsUrl(input.sourceUrl)) {
    return null;
  }

  const referer = input.referer?.startsWith("https://")
    ? input.referer
    : undefined;
  const userAgent = input.userAgent?.trim() || undefined;

  registerOpenStreamUrl(input.sourceUrl, { referer, userAgent });

  const unavailableReason = getUnavailableReason(input.sourceUrl);
  const categoryName = CATEGORY_NAMES[input.category] ?? "Entertainment";
  const name = input.name.replace(/\s+/g, " ").trim() || input.provider;

  return {
    id: input.id,
    name,
    category: input.category,
    categoryName,
    country: input.country.toUpperCase(),
    logoUrl: httpsLogo(input.logoUrl),
    playUrl: unavailableReason ? null : buildLivePlayUrl(input.sourceUrl),
    sourceUrl: input.sourceUrl,
    sourceHost: new URL(input.sourceUrl).hostname,
    availability: unavailableReason ? "unsupported" : "ready",
    unavailableReason,
    kind: "channel",
    startsAt: null,
    label: input.label ?? input.provider,
    provider: input.provider,
    searchText: buildSearchText([
      name,
      input.provider,
      input.country,
      input.category,
      categoryName,
      input.label,
    ]),
  };
};

const streamUrlFromUnknown = (value: unknown) => {
  if (typeof value === "string") {
    return value;
  }

  if (
    value &&
    typeof value === "object" &&
    "url" in value &&
    typeof value.url === "string"
  ) {
    return value.url;
  }

  return null;
};

export const channelsFromJestPayload = (payload: unknown): LiveChannel[] => {
  const rows = z.array(z.unknown()).safeParse(payload);

  if (!rows.success) {
    return [];
  }

  const channels: LiveChannel[] = [];

  for (const row of rows.data) {
    const parsed = JestChannelSchema.safeParse(row);

    if (!parsed.success) {
      continue;
    }

    const channel = toLiveChannel({
      id: `jest-${slugify(parsed.data.id)}`,
      name: parsed.data.name,
      provider: "TV.Jest",
      country: parsed.data.country ?? "INT",
      category: "news",
      logoUrl: parsed.data.thumbnailUrl,
      sourceUrl: parsed.data.src,
      label: "TV.Jest",
    });

    if (channel) {
      channels.push(channel);
    }
  }

  return channels;
};

export const channelsFromFamelackPayload = (
  payload: unknown,
): LiveChannel[] => {
  const rows = z.array(z.unknown()).safeParse(payload);

  if (!rows.success) {
    return [];
  }

  const channels: LiveChannel[] = [];

  for (const row of rows.data) {
    const parsed = FamelackChannelSchema.safeParse(row);

    if (!parsed.success || parsed.data.isGeoBlocked) {
      continue;
    }

    const sourceUrl = (parsed.data.sources?.streams ?? [])
      .map(streamUrlFromUnknown)
      .find((url): url is string => Boolean(url && isDirectHlsUrl(url)));

    if (!sourceUrl) {
      continue;
    }

    const channel = toLiveChannel({
      id: `famelack-${slugify(parsed.data.nanoid)}`,
      name: parsed.data.name,
      provider: "Famelack",
      country: parsed.data.country ?? "US",
      category: "entertainment",
      sourceUrl,
      label: "Famelack",
    });

    if (channel) {
      channels.push(channel);
    }
  }

  return channels;
};

const pickShowroomStream = (
  streams: Array<z.infer<typeof ShowroomStreamSchema>>,
) => {
  const playable = streams.filter(
    (stream) =>
      (stream.type === undefined || stream.type === "hls") &&
      isDirectHlsUrl(stream.url),
  );

  return (
    playable.find((stream) => stream.is_default) ??
    [...playable].sort(
      (left, right) => (right.quality ?? 0) - (left.quality ?? 0),
    )[0] ??
    null
  );
};

export const channelsFromShowroomPayload = (
  payload: unknown,
): LiveChannel[] => {
  if (!payload || typeof payload !== "object" || !("onlives" in payload)) {
    return [];
  }

  const groups = z
    .array(z.object({ lives: z.array(z.unknown()).optional() }))
    .safeParse(payload.onlives);

  if (!groups.success) {
    return [];
  }

  const seen = new Set<number>();
  const channels: LiveChannel[] = [];

  for (const group of groups.data) {
    for (const live of group.lives ?? []) {
      const parsed = ShowroomLiveSchema.safeParse(live);

      if (!parsed.success || seen.has(parsed.data.room_id)) {
        continue;
      }

      const stream = pickShowroomStream(parsed.data.streaming_url_list ?? []);

      if (!stream) {
        continue;
      }

      seen.add(parsed.data.room_id);
      const channel = toLiveChannel({
        id: `showroom-${parsed.data.room_id}`,
        name:
          parsed.data.main_name?.trim() ||
          parsed.data.room_url_key ||
          `Room ${parsed.data.room_id}`,
        provider: "SHOWROOM",
        country: "JP",
        category: "entertainment",
        logoUrl: parsed.data.image,
        sourceUrl: stream.url,
        label: "SHOWROOM · Live now",
      });

      if (channel) {
        channels.push(channel);
      }
    }
  }

  return channels;
};

const explorerSource = (row: unknown) => {
  if (!Array.isArray(row) || row.length < 2 || typeof row[1] !== "string") {
    return null;
  }

  return {
    url: row[1],
    referer: typeof row[2] === "string" ? row[2] : undefined,
    userAgent: typeof row[3] === "string" ? row[3] : undefined,
    quality: typeof row[0] === "string" ? row[0] : "",
  };
};

const qualityRank = (quality: string) => {
  if (quality.includes("1080")) return 3;
  if (quality.includes("720")) return 2;
  if (quality.includes("576")) return 1;
  return 0;
};

export const channelsFromTvExplorerPayload = (
  payload: unknown,
): LiveChannel[] => {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return [];
  }

  const channels: LiveChannel[] = [];

  for (const [key, row] of Object.entries(payload)) {
    if (!Array.isArray(row) || row.length < 6) {
      continue;
    }

    const name = typeof row[0] === "string" ? row[0] : "";
    const logo = typeof row[1] === "string" ? row[1] : null;
    const country = typeof row[3] === "string" ? row[3].toUpperCase() : "";

    // Worldwide list is ~9k and mostly duplicates iptv-org. Keep US and CA.
    if (country !== "US" && country !== "CA") {
      continue;
    }

    const sources = z.array(z.unknown()).safeParse(row[5]);

    if (!sources.success || !name) {
      continue;
    }

    const playable = sources.data
      .map(explorerSource)
      .filter((source): source is NonNullable<typeof source> =>
        Boolean(source && isDirectHlsUrl(source.url)),
      )
      .sort(
        (left, right) => qualityRank(right.quality) - qualityRank(left.quality),
      );
    const best = playable[0];

    if (!best) {
      continue;
    }

    const channel = toLiveChannel({
      id: `tvexplorer-${slugify(key)}`,
      name,
      provider: "TV Explorer",
      country,
      category: "entertainment",
      logoUrl: logo,
      sourceUrl: best.url,
      referer: best.referer,
      userAgent: best.userAgent,
      label: "TV Explorer",
    });

    if (channel) {
      channels.push(channel);
    }
  }

  return channels;
};

const KORYO_FEEDS = [
  {
    id: "koryo-kctv",
    name: "KCTV",
    category: "news",
    url: "https://live.koryocdn.org/kctv/index.m3u8",
  },
  {
    id: "koryo-ryongnamsan",
    name: "Ryongnamsan",
    category: "entertainment",
    url: "https://live.koryocdn.org/ryongnamsan/index.m3u8",
  },
  {
    id: "koryo-sports",
    name: "KCTV Sports",
    category: "sports",
    url: "https://live.koryocdn.org/sports/index.m3u8",
  },
  {
    id: "koryo-intchoson",
    name: "KCTV International",
    category: "news",
    url: "https://stream.intchoson.com/kctv/main_stream.m3u8",
  },
  {
    id: "koryo-nknews",
    name: "NK News TV",
    category: "news",
    url: "https://streamer.nknews.org/tvhls/stream.m3u8",
    referer: "https://kcnawatch.org/",
  },
] as const;

export const koryoLiveChannels = (): LiveChannel[] =>
  KORYO_FEEDS.flatMap((feed) => {
    const channel = toLiveChannel({
      id: feed.id,
      name: feed.name,
      provider: "Koryo",
      country: "KP",
      category: feed.category,
      sourceUrl: feed.url,
      referer: "referer" in feed ? feed.referer : undefined,
      label: "Koryo · Not 24/7",
    });

    return channel ? [channel] : [];
  });

const fetchJson = async (url: string) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      cache: "no-store",
      headers: {
        Accept: "application/json",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      },
      signal: controller.signal,
      ...liveUpstreamDispatcherInit(),
    });

    if (!response.ok) {
      throw new Error(`${url} returned ${response.status}`);
    }

    return (await response.json()) as unknown;
  } finally {
    clearTimeout(timeout);
  }
};

const loadOrEmpty = async <T>(
  url: string,
  map: (payload: unknown) => T[],
): Promise<T[]> => {
  try {
    return map(await fetchJson(url));
  } catch {
    return [];
  }
};

export const loadFmhySupplementalChannels = async (): Promise<
  LiveChannel[]
> => {
  const [jest, famelackUs, famelackCa, showroom, explorer] = await Promise.all([
    loadOrEmpty(JEST_URL, channelsFromJestPayload),
    loadOrEmpty(FAMELACK_US_URL, channelsFromFamelackPayload),
    loadOrEmpty(FAMELACK_CA_URL, channelsFromFamelackPayload),
    loadOrEmpty(SHOWROOM_URL, channelsFromShowroomPayload),
    loadOrEmpty(TV_EXPLORER_URL, channelsFromTvExplorerPayload),
  ]);

  return [
    ...koryoLiveChannels(),
    ...jest,
    ...famelackUs,
    ...famelackCa,
    ...showroom,
    ...explorer,
  ];
};
