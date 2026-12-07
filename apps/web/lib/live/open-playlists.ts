import {
  buildPlutoStreamUrl,
  getPlutoChannelId,
  getPlutoGuide,
} from "@/lib/live/pluto";
import type { M3uEntry } from "@/lib/live/m3u-parser";
import { parseM3uPlaylist } from "@/lib/live/m3u-parser";
import {
  registerOpenStreamUrl,
  resetOpenStreamRegistry,
} from "@/lib/live/open-stream-registry";
import { getUnavailableReason } from "@/lib/live/availability";
import {
  buildLiveChannelsResponse,
  dedupeLiveChannels,
  fillProgramsByUniqueName,
} from "@/lib/live/guide-utils";
import { buildLivePlayUrl } from "@/lib/live/playback";
import { buildSamsungLiveChannels } from "@/lib/live/samsung-streams";
import { liveUpstreamDispatcherInit } from "@/lib/live/upstream-dispatcher";
import type {
  LiveChannel,
  LiveChannelsResponse,
  LiveProgram,
} from "@/lib/live/types";
import {
  loadXmltvGuide,
  programsForGuideId,
  programsForGuideName,
  type XmltvGuide,
} from "@/lib/live/xmltv";

const PLAYLIST_FETCH_TIMEOUT_MS = 30_000;
const PLAYLIST_FETCH_RETRIES = 2;

type OpenPlaylistSource = {
  id: string;
  url: string;
  country: "US" | "CA";
  providerLabel?: string;
  countries?: Set<string>;
  tvgIdRegions?: Set<string>;
  epgUrls?: string[];
};

const SAMSUNG_TV_PLUS_US_EPG =
  "https://raw.githubusercontent.com/matthuisman/i.mjh.nz/master/SamsungTVPlus/us.xml.gz";

const OPEN_PLAYLIST_SOURCES: OpenPlaylistSource[] = [
  {
    id: "iptv-org-us",
    url: "https://iptv-org.github.io/iptv/countries/us.m3u",
    country: "US",
    providerLabel: "IPTV",
  },
  {
    id: "iptv-org-ca",
    url: "https://iptv-org.github.io/iptv/countries/ca.m3u",
    country: "CA",
    providerLabel: "IPTV",
  },
  {
    id: "iptv-org-eng",
    url: "https://iptv-org.github.io/iptv/languages/eng.m3u",
    country: "US",
    providerLabel: "IPTV",
    tvgIdRegions: new Set(["us", "ca"]),
    countries: new Set(["US", "CA"]),
  },
  {
    id: "free-tv",
    url: "https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8",
    country: "US",
    providerLabel: "Free-TV",
    countries: new Set(["US", "CA"]),
  },
  {
    id: "pluto-us",
    url: "https://raw.githubusercontent.com/BuddyChewChew/app-m3u-generator/main/playlists/plutotv_us.m3u",
    country: "US",
    providerLabel: "Pluto TV",
  },
  {
    id: "tubi-us",
    url: "https://raw.githubusercontent.com/BuddyChewChew/app-m3u-generator/main/playlists/tubi_all.m3u",
    country: "US",
    providerLabel: "Tubi",
  },
  {
    id: "roku-us",
    url: "https://raw.githubusercontent.com/BuddyChewChew/app-m3u-generator/main/playlists/roku_all.m3u",
    country: "US",
    providerLabel: "Roku",
  },
  {
    id: "iptv-org-us-xumo",
    url: "https://raw.githubusercontent.com/iptv-org/iptv/master/streams/us_xumo.m3u",
    country: "US",
    providerLabel: "Xumo",
    epgUrls: [SAMSUNG_TV_PLUS_US_EPG],
  },
  {
    id: "iptv-org-us-stirr",
    url: "https://raw.githubusercontent.com/iptv-org/iptv/master/streams/us_stirr.m3u",
    country: "US",
    providerLabel: "STIRR",
  },
  {
    id: "iptv-org-us-distro",
    url: "https://raw.githubusercontent.com/iptv-org/iptv/master/streams/us_distro.m3u",
    country: "US",
    providerLabel: "DistroTV",
  },
  {
    id: "freetvgarden-us",
    url: "https://raw.githubusercontent.com/abhijeet620380/freetvgarden-data-v2/main/iptv/countries/us.m3u",
    country: "US",
    providerLabel: "FreeTVGarden",
  },
  {
    id: "freetvgarden-ca",
    url: "https://raw.githubusercontent.com/abhijeet620380/freetvgarden-data-v2/main/iptv/countries/ca.m3u",
    country: "CA",
    providerLabel: "FreeTVGarden",
  },
];

const BOOTSTRAP_SOURCE_IDS = new Set([
  "iptv-org-us",
  "iptv-org-ca",
  "pluto-us",
]);

const BOOTSTRAP_LIMIT_PER_SOURCE = 120;

const BOOTSTRAP_PRIORITY_QUERIES = [
  "hunter x hunter",
  "naruto",
  "anime x hidive",
  "jojo",
  "filmrise anime",
  "retrocrush",
  "cartoon network",
  "cnn",
  "espn",
  "nickelodeon",
  "disney",
  "fox news",
  "mtv",
  "hbo",
  "tbs",
  "tnt",
];

const GROUP_CATEGORY_MAP: Record<string, string> = {
  animation: "kids",
  anime: "anime",
  business: "news",
  comedy: "entertainment",
  cooking: "entertainment",
  culture: "entertainment",
  documentary: "documentary",
  education: "documentary",
  entertainment: "entertainment",
  family: "entertainment",
  general: "entertainment",
  kids: "kids",
  legislative: "news",
  lifestyle: "entertainment",
  movies: "movies",
  music: "music",
  news: "news",
  outdoor: "sports",
  public: "entertainment",
  relax: "entertainment",
  religious: "entertainment",
  science: "documentary",
  series: "entertainment",
  shop: "entertainment",
  sports: "sports",
  travel: "entertainment",
  weather: "news",
};

const CATEGORY_NAMES: Record<string, string> = {
  anime: "Anime",
  music: "Music",
  documentary: "Documentary",
  entertainment: "Entertainment",
  kids: "Kids",
  movies: "Movies",
  news: "News",
  sports: "Sports",
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const titleCase = (value: string) =>
  value
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");

const getCategoryName = (category: string) =>
  CATEGORY_NAMES[category] ?? titleCase(category);

const buildSearchText = (parts: Array<string | null | undefined>) =>
  parts
    .filter((part): part is string => Boolean(part))
    .join(" ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const slugify = (value: string) =>
  value.toLowerCase().replace(/[^a-z0-9]+/g, "-");

const fetchPlaylistText = async (url: string) => {
  let lastError: unknown;

  for (let attempt = 0; attempt < PLAYLIST_FETCH_RETRIES; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      PLAYLIST_FETCH_TIMEOUT_MS,
    );

    try {
      const response = await fetch(url, {
        cache: "no-store",
        headers: {
          Accept: "application/vnd.apple.mpegurl, application/x-mpegURL, */*",
        },
        signal: controller.signal,
        ...liveUpstreamDispatcherInit(),
      });

      if (!response.ok) {
        throw new Error(`playlist ${url} returned ${response.status}`);
      }

      return response.text();
    } catch (error) {
      lastError = error;

      if (attempt < PLAYLIST_FETCH_RETRIES - 1) {
        await sleep(250 * (attempt + 1));
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`playlist ${url} failed`);
};

const resolveCategory = (groupTitle: string | null) => {
  const primary = groupTitle?.split(";")[0]?.trim().toLowerCase() ?? "";
  const category = GROUP_CATEGORY_MAP[primary] ?? "entertainment";

  return {
    category,
    categoryName: getCategoryName(category),
  };
};

const matchesTvgIdRegion = (tvgId: string | null, regions: Set<string>) => {
  if (!tvgId) {
    return false;
  }

  const normalized = tvgId.toLowerCase();

  return [...regions].some(
    (region) =>
      normalized.includes(`.${region}@`) || normalized.endsWith(`.${region}`),
  );
};

const shouldIncludeEntry = (entry: M3uEntry, source: OpenPlaylistSource) => {
  if (source.tvgIdRegions || source.countries) {
    const country = entry.country?.toUpperCase() ?? null;
    const matchesCountry = country
      ? (source.countries?.has(country) ?? false)
      : false;
    const matchesRegion = source.tvgIdRegions
      ? matchesTvgIdRegion(entry.tvgId, source.tvgIdRegions)
      : false;

    if (!matchesCountry && !matchesRegion) {
      return false;
    }
  }

  if (/\[geo-blocked\]/i.test(entry.name)) {
    return false;
  }

  return true;
};

const normalizeOpenPlaylistEntry = (
  entry: M3uEntry,
  source: OpenPlaylistSource,
): LiveChannel => {
  const { category, categoryName } = resolveCategory(entry.groupTitle);
  const channelId = entry.tvgId
    ? `open-${slugify(source.id)}-${slugify(entry.tvgId)}`
    : `open-${slugify(`${source.id}-${entry.name}-${entry.url}`)}`;

  // Entries have already passed the HTTPS HLS parser. Register before checking availability.
  registerOpenStreamUrl(entry.url, {
    userAgent: entry.userAgent ?? undefined,
    referer: entry.referer ?? undefined,
  });

  const unavailableReason = getUnavailableReason(entry.url);

  const groupLabel = entry.groupTitle?.split(";")[0]?.trim() ?? null;
  const label =
    [source.providerLabel, groupLabel].filter(Boolean).join(" · ") || null;

  return {
    id: channelId,
    name: entry.name.replace(/\s*\[[^\]]+\]\s*/g, " ").trim(),
    category,
    categoryName,
    country: entry.country?.toUpperCase() ?? source.country,
    logoUrl: entry.tvgLogo,
    playUrl: unavailableReason ? null : buildLivePlayUrl(entry.url),
    sourceUrl: entry.url,
    sourceHost: new URL(entry.url).hostname,
    availability: unavailableReason ? "unsupported" : "ready",
    unavailableReason,
    kind: "channel",
    startsAt: null,
    label,
    provider: source.providerLabel ?? "Open",
    searchText: buildSearchText([
      entry.name,
      entry.tvgId,
      entry.groupTitle,
      source.providerLabel,
      category,
      categoryName,
      source.country,
      entry.country,
    ]),
  };
};

const prioritizeBootstrapEntries = (entries: M3uEntry[]) => {
  const prioritized: M3uEntry[] = [];
  const regular: M3uEntry[] = [];

  for (const entry of entries) {
    const normalizedName = entry.name.toLowerCase();
    const isPriority = BOOTSTRAP_PRIORITY_QUERIES.some((query) =>
      normalizedName.includes(query),
    );

    if (isPriority) {
      prioritized.push(entry);
    } else {
      regular.push(entry);
    }
  }

  return [...prioritized, ...regular].slice(0, BOOTSTRAP_LIMIT_PER_SOURCE);
};

const GUIDE_URL_RE = /^https:\/\/\S+\.xml(?:\.gz)?(?:\?\S*)?$/i;

export const parsePlaylistGuideUrls = (playlist: string) => {
  const lineBreak = playlist.indexOf("\n");
  const header = playlist.slice(
    0,
    lineBreak === -1 ? playlist.length : lineBreak,
  );
  const match = /(?:^|\s)(?:url-tvg|x-tvg-url)="([^"]+)"/i.exec(header);

  if (!match?.[1]) {
    return [];
  }

  const urls = match[1]
    .split(",")
    .map((url) => url.trim())
    .filter((url) => GUIDE_URL_RE.test(url));

  // A long header is a bundle of unrelated country guides, not this playlist.
  return urls.length > 2 ? [] : urls;
};

const loadPlaylistGuides = async (
  source: OpenPlaylistSource,
  playlist: string,
) => {
  const urls = [...parsePlaylistGuideUrls(playlist), ...(source.epgUrls ?? [])];
  const guides = await Promise.all(urls.map((url) => loadXmltvGuide(url)));

  return guides.filter((guide): guide is XmltvGuide => guide !== null);
};

const programsForEntry = (
  guides: XmltvGuide[],
  entry: M3uEntry,
  channelName: string,
  plutoPrograms: LiveProgram[],
) => {
  if (plutoPrograms.length > 0) {
    return plutoPrograms;
  }

  return (
    programsForGuideId(guides, entry.tvgId) ??
    programsForGuideName(guides, channelName)
  );
};

const loadPlaylistSource = async (
  source: OpenPlaylistSource,
  bootstrap: boolean,
) => {
  const text = await fetchPlaylistText(source.url);
  let entries = parseM3uPlaylist(text).filter((entry) =>
    shouldIncludeEntry(entry, source),
  );

  if (bootstrap) {
    entries = prioritizeBootstrapEntries(entries);
  }

  const [pluto, guides] = await Promise.all([
    entries.some((entry) => getPlutoChannelId(entry.url))
      ? getPlutoGuide().catch(() => null)
      : Promise.resolve(null),
    loadPlaylistGuides(source, text),
  ]);
  return entries.map((entry) => {
    const plutoId = getPlutoChannelId(entry.url);
    const resolvedEntry =
      pluto && plutoId
        ? { ...entry, url: buildPlutoStreamUrl(pluto, plutoId) }
        : entry;
    const channel = normalizeOpenPlaylistEntry(resolvedEntry, source);
    const programs = programsForEntry(
      guides,
      entry,
      channel.name,
      pluto && plutoId ? (pluto.programs.get(plutoId) ?? []) : [],
    );

    return programs?.length ? { ...channel, programs } : channel;
  });
};

const resolvePlaylistSources = (options: {
  bootstrap: boolean;
  supplemental: boolean;
}) => {
  if (options.bootstrap) {
    return OPEN_PLAYLIST_SOURCES.filter((source) =>
      BOOTSTRAP_SOURCE_IDS.has(source.id),
    );
  }

  if (options.supplemental) {
    return OPEN_PLAYLIST_SOURCES.filter(
      (source) => !BOOTSTRAP_SOURCE_IDS.has(source.id),
    );
  }

  return OPEN_PLAYLIST_SOURCES;
};

export const loadLiveChannelsFromOpenPlaylists = async (options?: {
  bootstrap?: boolean;
  supplemental?: boolean;
  resetRegistry?: boolean;
}): Promise<LiveChannelsResponse> => {
  const bootstrap = options?.bootstrap ?? false;
  const supplemental = options?.supplemental ?? false;
  const resetRegistry = options?.resetRegistry ?? true;

  if (resetRegistry) {
    resetOpenStreamRegistry();
  }

  const sources = resolvePlaylistSources({ bootstrap, supplemental });

  const playlistResults = await Promise.allSettled(
    sources.map((source) => loadPlaylistSource(source, bootstrap)),
  );

  const channels = fillProgramsByUniqueName(
    dedupeLiveChannels([
      ...buildSamsungLiveChannels(),
      ...playlistResults.flatMap((result) =>
        result.status === "fulfilled" ? result.value : [],
      ),
    ]),
  );

  return buildLiveChannelsResponse(channels, {
    guidePhase: bootstrap
      ? "bootstrap"
      : supplemental
        ? "supplemental"
        : "full",
    guideComplete: !bootstrap && !supplemental,
  });
};
