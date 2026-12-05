import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  getOpenStreamPlaybackConfig,
  registerOpenStreamUrl,
  type OpenStreamPlaybackConfig,
} from "@/lib/live/open-stream-registry";
import { buildLivePlayUrl } from "@/lib/live/playback";
import type { LiveChannel } from "@/lib/live/types";
import { liveUpstreamDispatcherInit } from "@/lib/live/upstream-dispatcher";

const PROBE_TIMEOUT_MS = 3_500;
const PROBE_CONCURRENCY = 64;
const MAX_VARIANTS = 4;
const PLAYLIST_BYTES = 48_000;
const SEGMENT_BYTES = 1_024;
const SUCCESS_TTL_MS = 30 * 60 * 1000;
const FAILURE_TTL_MS = 10 * 60 * 1000;
const SAVE_EVERY = 150;
const CACHE_VERSION = 1;

const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const MEMORY_KEY = "__tvtvmeLiveProbeCache";
const DEFAULT_CACHE_FILE = path.join(
  os.tmpdir(),
  "tvtvme-live-probe-cache.json",
);

type ProbeRecord = {
  ok: boolean;
  expiresAt: number;
  upstreamUrl: string | null;
  registerUrls: string[];
};

type CacheFile = {
  version: number;
  entries: Record<string, ProbeRecord>;
};

type ProbeOptions = {
  /** null skips the disk cache. Omit to use the temp-dir cache. */
  cacheFile?: string | null;
  concurrency?: number;
  /**
   * Stop blocking once this many milliseconds have passed. Channels not
   * checked yet stay in the result. Workers keep filling the probe cache.
   */
  deadlineMs?: number;
};

const UNPROBED = Symbol("unprobed");

type FetchedBody = {
  bytes: Uint8Array;
  status: number;
  contentType: string | null;
  finalUrl: string;
};

const memoryCache = () => {
  const store = globalThis as typeof globalThis & {
    [MEMORY_KEY]?: Map<string, ProbeRecord>;
  };

  if (!store[MEMORY_KEY]) {
    store[MEMORY_KEY] = new Map();
  }

  return store[MEMORY_KEY];
};

const inflightProbes = new Map<string, Promise<ProbeRecord>>();

export const resetLiveProbeCache = () => {
  memoryCache().clear();
  inflightProbes.clear();
};

const httpsUrl = (value: string) => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
};

const lookupConfig = (url: string): OpenStreamPlaybackConfig => {
  const normalized = httpsUrl(url);

  return (
    getOpenStreamPlaybackConfig(url) ??
    (normalized ? getOpenStreamPlaybackConfig(normalized) : null) ??
    {}
  );
};

const probeHeaders = (config: OpenStreamPlaybackConfig) => {
  const headers: Record<string, string> = {
    "User-Agent": config.userAgent ?? DEFAULT_USER_AGENT,
  };

  if (config.referer) {
    headers.Referer = config.referer;
  }

  return headers;
};

const readLimited = async (response: Response, maxBytes: number) => {
  const reader = response.body?.getReader();

  if (!reader) {
    const buffered = new Uint8Array(await response.arrayBuffer());
    return buffered.subarray(0, maxBytes);
  }

  const chunks: Uint8Array[] = [];
  let total = 0;

  while (total < maxBytes) {
    const { done, value } = await reader.read();

    if (done || !value) {
      break;
    }

    chunks.push(value);
    total += value.byteLength;
  }

  await reader.cancel().catch(() => undefined);

  const out = new Uint8Array(Math.min(total, maxBytes));
  let offset = 0;

  for (const chunk of chunks) {
    const take = Math.min(chunk.byteLength, out.length - offset);

    if (take <= 0) {
      break;
    }

    out.set(chunk.subarray(0, take), offset);
    offset += take;
  }

  return out;
};

const fetchLimited = async (
  url: string,
  config: OpenStreamPlaybackConfig,
  maxBytes: number,
): Promise<FetchedBody | null> => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      cache: "no-store",
      headers: probeHeaders(config),
      redirect: "follow",
      signal: controller.signal,
      ...liveUpstreamDispatcherInit(),
    });
    const finalUrl = httpsUrl(response.url || url);

    if (!finalUrl) {
      return null;
    }

    return {
      bytes: await readLimited(response, maxBytes),
      status: response.status,
      contentType: response.headers.get("content-type"),
      finalUrl,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
};

const decodePlaylist = (bytes: Uint8Array) =>
  new TextDecoder().decode(bytes).replace(/^\uFEFF/, "");

const isHttpOk = (status: number) => status >= 200 && status < 300;

const isPlaylist = (body: FetchedBody) =>
  isHttpOk(body.status) && decodePlaylist(body.bytes).includes("#EXTM3U");

type Variant = {
  bandwidth: number;
  url: string;
  video: boolean;
};

const parseVariants = (text: string, manifestUrl: string) => {
  const lines = text.split(/\r?\n/);
  const variants: Variant[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]?.trim() ?? "";

    if (!line.startsWith("#EXT-X-STREAM-INF:")) {
      continue;
    }

    const attrs = line.slice("#EXT-X-STREAM-INF:".length);
    const bandwidth = Number(/BANDWIDTH=(\d+)/i.exec(attrs)?.[1] ?? 0);
    const codecs = /CODECS="([^"]*)"/i.exec(attrs)?.[1] ?? "";
    const hasResolution = /RESOLUTION=\d+x\d+/i.test(attrs);
    const videoCodec = /avc1|hvc1|hev1|vp09|av01|mp4v|dvh1/i.test(codecs);
    let cursor = index + 1;

    while (cursor < lines.length && !lines[cursor]?.trim()) {
      cursor += 1;
    }

    const next = lines[cursor]?.trim() ?? "";

    if (!next || next.startsWith("#")) {
      continue;
    }

    const resolved = httpsUrl(new URL(next, manifestUrl).toString());

    if (!resolved) {
      continue;
    }

    variants.push({
      bandwidth,
      url: resolved,
      video: hasResolution || videoCodec || !codecs,
    });
  }

  return variants.sort((left, right) => right.bandwidth - left.bandwidth);
};

const isBeacon = (url: string) => /beacon/i.test(url);

const parseSegmentUrls = (text: string, manifestUrl: string) => {
  const urls: string[] = [];
  const mapped = /#EXT-X-MAP:[^\n]*URI="([^"]+)"/i.exec(text);

  if (mapped?.[1]) {
    const initUrl = httpsUrl(new URL(mapped[1], manifestUrl).toString());

    if (initUrl && !isBeacon(initUrl)) {
      urls.push(initUrl);
    }
  }

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();

    if (!trimmed || trimmed.startsWith("#") || isBeacon(trimmed)) {
      continue;
    }

    const resolved = httpsUrl(new URL(trimmed, manifestUrl).toString());

    if (!resolved || isBeacon(resolved)) {
      continue;
    }

    urls.push(resolved);

    if (urls.length >= 3) {
      break;
    }
  }

  return urls;
};

const looksLikeMarkup = (bytes: Uint8Array) => {
  const start = new TextDecoder()
    .decode(bytes.subarray(0, 24))
    .trimStart()
    .toLowerCase();

  return (
    start.startsWith("<") || start.startsWith("{") || start.startsWith("[")
  );
};

const hasFtyp = (bytes: Uint8Array) =>
  new TextDecoder().decode(bytes.subarray(0, 32)).includes("ftyp");

const hasTransportSync = (bytes: Uint8Array) => {
  if (bytes[0] === 0x47) {
    return true;
  }

  const limit = Math.min(bytes.length, 188 * 2);

  for (let index = 1; index < limit; index += 1) {
    if (bytes[index] === 0x47 && index % 188 === 0) {
      return true;
    }
  }

  return false;
};

const isPlayableSegment = (body: FetchedBody) => {
  if (!isHttpOk(body.status) || body.bytes.length === 0) {
    return false;
  }

  const contentType = (body.contentType ?? "").toLowerCase();

  if (
    contentType.includes("text/html") ||
    contentType.includes("application/json") ||
    contentType.includes("application/xhtml")
  ) {
    return false;
  }

  if (looksLikeMarkup(body.bytes)) {
    return false;
  }

  if (hasTransportSync(body.bytes) || hasFtyp(body.bytes)) {
    return true;
  }

  return (
    contentType.startsWith("video/") ||
    contentType.includes("mp2t") ||
    contentType.includes("mp4")
  );
};

const failureRecord = (): ProbeRecord => ({
  ok: false,
  expiresAt: Date.now() + FAILURE_TTL_MS,
  upstreamUrl: null,
  registerUrls: [],
});

const successRecord = (
  upstreamUrl: string,
  registerUrls: string[],
): ProbeRecord => ({
  ok: true,
  expiresAt: Date.now() + SUCCESS_TTL_MS,
  upstreamUrl,
  registerUrls: [...new Set(registerUrls.filter((url) => httpsUrl(url)))],
});

const firstPlayableSegment = async (
  playlist: FetchedBody,
  config: OpenStreamPlaybackConfig,
) => {
  const text = decodePlaylist(playlist.bytes);
  const segments = parseSegmentUrls(text, playlist.finalUrl);

  for (const segmentUrl of segments) {
    const segment = await fetchLimited(segmentUrl, config, SEGMENT_BYTES);

    if (segment && isPlayableSegment(segment)) {
      return segment.finalUrl;
    }
  }

  return null;
};

const probeUpstream = async (
  sourceUrl: string,
  config: OpenStreamPlaybackConfig,
): Promise<ProbeRecord> => {
  const canonical = httpsUrl(sourceUrl);

  if (!canonical) {
    return failureRecord();
  }

  const master = await fetchLimited(canonical, config, PLAYLIST_BYTES);

  if (!master || !isPlaylist(master)) {
    return failureRecord();
  }

  const masterText = decodePlaylist(master.bytes);
  const registered = [canonical, master.finalUrl];

  if (masterText.includes("#EXT-X-STREAM-INF:")) {
    const variants = parseVariants(masterText, master.finalUrl);
    const video = variants.filter((variant) => variant.video);
    const ladder = (video.length > 0 ? video : variants).slice(0, MAX_VARIANTS);
    let skippedBrokenRung = false;

    for (const variant of ladder) {
      const media = await fetchLimited(variant.url, config, PLAYLIST_BYTES);

      if (!media || !isPlaylist(media)) {
        skippedBrokenRung = true;
        continue;
      }

      const segmentUrl = await firstPlayableSegment(media, config);

      if (!segmentUrl) {
        skippedBrokenRung = true;
        continue;
      }

      registered.push(variant.url, media.finalUrl, segmentUrl);

      // A dead higher rung must not stay in the master, or hls.js can pick it again.
      const upstreamUrl = skippedBrokenRung ? variant.url : canonical;

      return successRecord(upstreamUrl, registered);
    }

    return failureRecord();
  }

  const segmentUrl = await firstPlayableSegment(master, config);

  if (!segmentUrl) {
    return failureRecord();
  }

  registered.push(segmentUrl);
  return successRecord(canonical, registered);
};

const applyRecord = (
  channel: LiveChannel,
  record: ProbeRecord,
): LiveChannel | null => {
  if (!record.ok || !record.upstreamUrl || !channel.sourceUrl) {
    return null;
  }

  const config = lookupConfig(channel.sourceUrl);

  const upstreamUrl = httpsUrl(record.upstreamUrl);

  if (!upstreamUrl) {
    return null;
  }

  for (const url of record.registerUrls) {
    registerOpenStreamUrl(url, config);
  }

  registerOpenStreamUrl(upstreamUrl, config);

  return {
    ...channel,
    sourceUrl: upstreamUrl,
    sourceHost: new URL(upstreamUrl).hostname,
    playUrl: buildLivePlayUrl(upstreamUrl),
    availability: "ready",
    unavailableReason: null,
  };
};

const loadDiskCache = async (cacheFile: string) => {
  try {
    const parsed = JSON.parse(await readFile(cacheFile, "utf8")) as CacheFile;

    if (parsed.version !== CACHE_VERSION || !parsed.entries) {
      return;
    }

    const now = Date.now();
    const cache = memoryCache();

    for (const [key, record] of Object.entries(parsed.entries)) {
      if (record.expiresAt > now && !cache.has(key)) {
        cache.set(key, record);
      }
    }
  } catch {
    void 0;
  }
};

const writeDiskCache = async (cacheFile: string) => {
  const entries: Record<string, ProbeRecord> = {};
  const now = Date.now();

  for (const [key, record] of memoryCache()) {
    if (record.expiresAt > now) {
      entries[key] = record;
    }
  }

  await mkdir(path.dirname(cacheFile), { recursive: true });
  const temporary = `${cacheFile}.${process.pid}.tmp`;
  await writeFile(
    temporary,
    JSON.stringify({ version: CACHE_VERSION, entries }),
  );
  await rename(temporary, cacheFile);
};

const remember = (
  key: string,
  record: ProbeRecord,
  cacheFile: string | null,
  state: { writes: number; pending: Promise<void> },
) => {
  memoryCache().set(key, record);

  if (!cacheFile) {
    return;
  }

  state.writes += 1;

  if (state.writes % SAVE_EVERY !== 0) {
    return;
  }

  state.pending = state.pending
    .then(() => writeDiskCache(cacheFile))
    .catch(() => undefined);
};

const snapshotProbedChannels = (
  ready: LiveChannel[],
  results: Array<LiveChannel | null | typeof UNPROBED>,
) =>
  results.flatMap((slot, index) => {
    if (slot === UNPROBED) {
      const channel = ready[index];
      return channel ? [channel] : [];
    }

    return slot ? [slot] : [];
  });

export const probeLiveChannels = async (
  channels: LiveChannel[],
  options: ProbeOptions = {},
): Promise<{ channels: LiveChannel[]; partial: boolean }> => {
  const cacheFile =
    options.cacheFile === undefined ? DEFAULT_CACHE_FILE : options.cacheFile;
  const ready = channels.filter(
    (channel) => channel.availability === "ready" && channel.sourceUrl,
  );

  try {
    if (cacheFile) {
      await loadDiskCache(cacheFile);
    }

    const startedAt = Date.now();
    const state = { writes: 0, pending: Promise.resolve() };
    const concurrency = Math.max(1, options.concurrency ?? PROBE_CONCURRENCY);
    const results: Array<LiveChannel | null | typeof UNPROBED> = Array.from(
      { length: ready.length },
      () => UNPROBED,
    );
    let cursor = 0;

    const worker = async () => {
      while (cursor < ready.length) {
        const index = cursor;
        cursor += 1;
        const channel = ready[index];

        if (!channel?.sourceUrl) {
          results[index] = null;
          continue;
        }

        const key = channel.sourceUrl;
        const cached = memoryCache().get(key);

        if (cached && cached.expiresAt > Date.now()) {
          results[index] = applyRecord(channel, cached);
          continue;
        }

        const existing = inflightProbes.get(key);
        const pending =
          existing ??
          probeUpstream(key, lookupConfig(key))
            .catch(() => failureRecord())
            .finally(() => {
              inflightProbes.delete(key);
            });

        if (!existing) {
          inflightProbes.set(key, pending);
        }

        const record = await pending;
        remember(key, record, cacheFile, state);
        results[index] = applyRecord(channel, record);
      }
    };

    const finished = (async () => {
      await Promise.all(
        Array.from({ length: Math.min(concurrency, ready.length) }, () =>
          worker(),
        ),
      );
      await state.pending;

      if (cacheFile) {
        await writeDiskCache(cacheFile).catch(() => undefined);
      }
    })();

    let partial = false;

    if (options.deadlineMs != null && options.deadlineMs > 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          partial = true;
          resolve();
        }, options.deadlineMs);
        void finished.then(
          () => {
            clearTimeout(timer);
            resolve();
          },
          () => {
            clearTimeout(timer);
            resolve();
          },
        );
      });
    } else {
      await finished;
    }

    const snapshot = results.slice();
    const channelsKept = snapshotProbedChannels(ready, snapshot);
    const stillChecking = snapshot.filter((slot) => slot === UNPROBED).length;

    if (ready.length >= 20) {
      console.info(
        partial
          ? `Live stream probe returned ${channelsKept.length} channels after ${Date.now() - startedAt}ms; ${stillChecking} still checking in the background`
          : `Live stream probe kept ${channelsKept.length} of ${ready.length} ready channels in ${Date.now() - startedAt}ms`,
      );
    }

    return { channels: channelsKept, partial };
  } catch (error) {
    console.error("Live stream probe failed:", error);
    return { channels: ready, partial: false };
  }
};

export const retainProbedChannels = async (
  channels: LiveChannel[],
  options: ProbeOptions = {},
) => (await probeLiveChannels(channels, options)).channels;
