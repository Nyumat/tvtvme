import {
  FetchLoader,
  type FragmentLoaderConstructor,
  type FragmentLoaderContext,
  type HlsConfig,
  type Loader,
  type LoaderCallbacks,
  type LoaderConfiguration,
  type LoaderContext,
  type LoaderResponse,
  type LoaderStats,
  type PlaylistLoaderConstructor,
  type PlaylistLoaderContext,
} from "hls.js";

import {
  buildInbandAudioMaster,
  inbandAudioPidFromUrl,
  NF_AUDIO_QUERY,
  rewriteMediaPlaylistAudioQuery,
  shouldSniffInbandAudio,
} from "@/lib/scrape/hls-inband-audio";
import { resolveHlsPlaylistUrl } from "@/lib/scrape/hls-url";
import { pngWrappedTransportStreamOffset } from "@/lib/scrape/media-sniff";
import { spokenLanguageCode } from "@/lib/scrape/spoken-audio";
import { createTsAudioPidFilter } from "@/lib/scrape/ts-audio-rewrite";
import {
  readTsAudioTracks,
  type TsAudioTrack,
} from "@/lib/scrape/ts-audio-tracks";
import {
  DOLBY_FALLBACK_HEADER,
  DOLBY_SEGMENT_LIMIT,
  DOLBY_SEGMENT_QUERY,
} from "@/lib/scrape/vidrock-dolby";
import { transcodeDolbyInBrowser } from "@/lib/scrape/vidrock-dolby-browser";

/**
 * hls.js turns progressive streaming off when `config.loader` is replaced.
 * These classes are assigned to `fLoader` and `pLoader` only, and delegate
 * to `config.loader` (FetchLoader while progressive is on).
 *
 * `LoaderContext.rangeEnd` is exclusive. hls.js sends
 * `Range: bytes=${rangeStart}-${rangeEnd - 1}`, so 8192 reads bytes 0–8191.
 */
const INBAND_SNIFF_BYTES = 8192;

const createHlsLoader = (config: HlsConfig): Loader<LoaderContext> => {
  const LoaderCtor = config.loader ?? FetchLoader;
  return new LoaderCtor(config);
};

const selectedInbandAudioPid = (url: string): number | null => {
  if (!url.includes(`${NF_AUDIO_QUERY}=`)) return null;
  return inbandAudioPidFromUrl(url);
};

/**
 * A ranged VidRock sniff can be the PNG prefix the no-range playback path
 * strips, or a short head that never reaches the PMT. Unwrap a leading PNG
 * before reading audio PIDs so English is visible in the same bytes playback
 * demuxes.
 */
const tracksFromTransportSniff = (bytes: Uint8Array): TsAudioTrack[] => {
  const offset = pngWrappedTransportStreamOffset(bytes);
  const transport = offset > 0 ? bytes.subarray(offset) : bytes;
  const head =
    transport.byteLength > INBAND_SNIFF_BYTES
      ? transport.subarray(0, INBAND_SNIFF_BYTES)
      : transport;
  return readTsAudioTracks(head);
};

/**
 * Spoken PID to keep when at least two languages share the file.
 * Match the playback language (`eng`/`en`, `jpn`/`ja`), then English, then
 * the first spoken track. Fewer than two spoken languages stays on the
 * original bytes. Omitted playback language means English.
 */
const defaultInbandAudioPid = (
  tracks: readonly TsAudioTrack[],
  preferredAudioLang?: string | null,
): number | null => {
  const spoken = tracks.filter(
    (track): track is TsAudioTrack & { lang: string } => track.lang != null,
  );
  if (spoken.length < 2) return null;
  const preferred = spokenLanguageCode(preferredAudioLang) ?? "en";
  const match = spoken.find(
    (track) => spokenLanguageCode(track.lang) === preferred,
  );
  if (match) return match.pid;
  const english = spoken.find(
    (track) => spokenLanguageCode(track.lang) === "en",
  );
  return (english ?? spoken[0]).pid;
};

/** One-shot fragments only. A leading non-sync byte is not a transport stream. */
const rewriteSpokenAudioPayload = (
  bytes: Uint8Array,
  preferredAudioLang?: string | null,
): Uint8Array | null => {
  if (bytes[0] !== 0x47) return null;
  const audioPid = defaultInbandAudioPid(
    tracksFromTransportSniff(bytes),
    preferredAudioLang,
  );
  if (audioPid == null) return null;
  return createTsAudioPidFilter(audioPid).push(bytes);
};

const concatBytes = (
  left: Uint8Array,
  right: Uint8Array,
): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(left.byteLength + right.byteLength);
  out.set(left, 0);
  out.set(right, left.byteLength);
  return out;
};

const isVidrockDolbyPlayUrl = (value: string): boolean => {
  if (!value.includes(`${DOLBY_SEGMENT_QUERY}=1`)) return false;
  try {
    const url = new URL(
      value,
      typeof window === "undefined"
        ? "https://localhost"
        : window.location.href,
    );
    if (url.searchParams.get(DOLBY_SEGMENT_QUERY) !== "1") return false;
    if (!url.pathname.startsWith("/api/scrape/play/")) return false;
    if (value.startsWith("/")) return true;
    if (typeof window === "undefined") return false;
    return url.origin === window.location.origin;
  } catch {
    return false;
  }
};

type SpokenAudioEmit =
  | { type: "original" }
  | { type: "bytes"; bytes: Uint8Array }
  | { type: "hold" };

/**
 * hls.js demuxes one AAC PID and ignores the ISO-639 tag. Providers often
 * list Hindi first. Hold the head until the PMT is readable, then keep the
 * preferred spoken elementary stream and drop the others. A payload that
 * does not start with the MPEG-TS sync byte passes through unchanged.
 */
const createSpokenAudioGate = (
  preferredAudioLang?: string | null,
): {
  push: (chunk: Uint8Array) => SpokenAudioEmit;
  flush: () => Uint8Array;
} => {
  let mode: "peek" | "raw" | "filter" = "peek";
  let pending = new Uint8Array(0);
  let filter: ReturnType<typeof createTsAudioPidFilter> | null = null;

  const asRaw = (bytes: Uint8Array): SpokenAudioEmit => {
    mode = "raw";
    pending = new Uint8Array(0);
    return { type: "bytes", bytes };
  };

  const asFilter = (pid: number, bytes: Uint8Array): SpokenAudioEmit => {
    mode = "filter";
    filter = createTsAudioPidFilter(pid);
    pending = new Uint8Array(0);
    const rewritten = filter.push(bytes);
    return rewritten.byteLength > 0
      ? { type: "bytes", bytes: rewritten }
      : { type: "hold" };
  };

  const decide = (bytes: Uint8Array): SpokenAudioEmit => {
    if (bytes.byteLength === 0) return { type: "hold" };
    if (bytes[0] !== 0x47) return asRaw(bytes);
    if (bytes.byteLength < 188 * 2) return { type: "hold" };
    const tracks = tracksFromTransportSniff(bytes);
    if (tracks.length === 0 && bytes.byteLength < INBAND_SNIFF_BYTES) {
      return { type: "hold" };
    }
    const pid = defaultInbandAudioPid(tracks, preferredAudioLang);
    if (pid == null) return asRaw(bytes);
    return asFilter(pid, bytes);
  };

  return {
    push: (chunk) => {
      if (mode === "raw") return { type: "original" };
      if (mode === "filter" && filter) {
        const rewritten = filter.push(chunk);
        return rewritten.byteLength > 0
          ? { type: "bytes", bytes: rewritten }
          : { type: "hold" };
      }
      if (
        pending.byteLength === 0 &&
        chunk.byteLength > 0 &&
        chunk[0] !== 0x47
      ) {
        mode = "raw";
        return { type: "original" };
      }
      pending = concatBytes(pending, chunk);
      return decide(pending);
    },
    flush: () => {
      if (mode === "filter" && filter) return filter.flush();
      if (mode !== "peek" || pending.byteLength === 0) return new Uint8Array(0);
      const decided = decide(pending);
      if (decided.type === "bytes") return decided.bytes;
      if (decided.type === "hold") {
        const held = pending;
        pending = new Uint8Array(0);
        mode = "raw";
        return held;
      }
      return new Uint8Array(0);
    },
  };
};

const toUint8Array = (data: string | ArrayBuffer | Uint8Array): Uint8Array => {
  if (typeof data === "string") {
    const bytes = new Uint8Array(data.length);
    for (let index = 0; index < data.length; index += 1) {
      bytes[index] = data.charCodeAt(index) & 0xff;
    }
    return bytes;
  }
  if (data instanceof Uint8Array) return data;
  return new Uint8Array(data);
};

const binaryBytes = (data: LoaderResponse["data"]): Uint8Array | null => {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return null;
};

/** hls.js demuxes an ArrayBuffer, so a Uint8Array view must not leak its allocation. */
const exactArrayBuffer = (bytes: Uint8Array): ArrayBuffer => {
  const { buffer, byteOffset, byteLength } = bytes;
  if (
    byteOffset === 0 &&
    byteLength === buffer.byteLength &&
    buffer instanceof ArrayBuffer
  ) {
    return buffer;
  }
  return bytes.slice().buffer;
};

const concatUint8 = (parts: readonly Uint8Array[]): ArrayBuffer => {
  let length = 0;
  for (const part of parts) length += part.byteLength;
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out.buffer;
};

const firstPlaylistUri = (playlist: string): string | null => {
  for (const rawLine of playlist.split("\n")) {
    const line = rawLine.replace(/\r$/, "").trim();
    if (!line || line.startsWith("#")) continue;
    return line;
  }
  return null;
};

const playlistBase = (playlistUrl: string): string => {
  if (/^https?:\/\//i.test(playlistUrl)) return playlistUrl;
  if (typeof window === "undefined") return playlistUrl;
  try {
    return new URL(playlistUrl, window.location.href).toString();
  } catch {
    return playlistUrl;
  }
};

const resolveSegmentUrl = (uri: string, playlistUrl: string): string | null =>
  resolveHlsPlaylistUrl(uri, playlistBase(playlistUrl));

abstract class HlsLoaderDelegate<T extends LoaderContext> implements Loader<T> {
  protected readonly hlsConfig: HlsConfig;

  /** FetchLoader is typed as Loader<LoaderContext>. Callers pass a subtype and get that same object back. */
  protected readonly inner: Loader<T>;

  constructor(config: HlsConfig) {
    this.hlsConfig = config;
    this.inner = createHlsLoader(config) as Loader<T>;
  }

  get stats(): LoaderStats {
    return this.inner.stats;
  }

  get context(): T | null {
    return this.inner.context;
  }

  set context(value: T | null) {
    this.inner.context = value;
  }

  abstract load(
    context: T,
    config: LoaderConfiguration,
    callbacks: LoaderCallbacks<T>,
  ): void;

  abort(): void {
    this.inner.abort();
  }

  destroy(): void {
    this.inner.destroy();
  }

  getCacheAge(): number | null {
    return this.inner.getCacheAge?.() ?? null;
  }

  getResponseHeader(name: string): string | null {
    return this.inner.getResponseHeader?.(name) ?? null;
  }
}

export class InbandFragmentLoader extends HlsLoaderDelegate<FragmentLoaderContext> {
  protected preferredAudioLang = "en";

  private readonly conversion = new AbortController();

  override abort(): void {
    this.conversion.abort();
    super.abort();
  }

  override destroy(): void {
    this.conversion.abort();
    super.destroy();
  }

  load(
    context: FragmentLoaderContext,
    config: LoaderConfiguration,
    callbacks: LoaderCallbacks<FragmentLoaderContext>,
  ): void {
    const pid = selectedInbandAudioPid(context.url);
    if (pid == null) {
      if (isVidrockDolbyPlayUrl(context.url)) {
        this.loadDolbySegment(context, config, callbacks);
        return;
      }
      // nf_audio above wins, including a Hindi menu choice. Every other
      // fragment — plain MPEG-TS and disguised jpg/hls_mps — keeps the
      // preferred spoken PID when several languages share the file.
      this.loadSpokenAudioSegment(context, config, callbacks);
      return;
    }

    const filter = createTsAudioPidFilter(pid);
    const filtered: Uint8Array[] = [];
    const onProgress = callbacks.onProgress;
    const wrapped: LoaderCallbacks<FragmentLoaderContext> = {
      onSuccess: (response, stats, loadedContext, networkDetails) => {
        if (!onProgress) {
          const bytes = binaryBytes(response.data);
          if (bytes) {
            const out = filter.push(bytes);
            if (out.byteLength > 0) filtered.push(out);
          }
        }
        const tail = filter.flush();
        if (onProgress) {
          if (tail.byteLength > 0) {
            onProgress(
              stats,
              loadedContext,
              exactArrayBuffer(tail),
              networkDetails,
            );
          }
        } else if (binaryBytes(response.data)) {
          if (tail.byteLength > 0) filtered.push(tail);
          response.data = concatUint8(filtered);
        }
        callbacks.onSuccess(response, stats, loadedContext, networkDetails);
      },
      onError: callbacks.onError,
      onTimeout: callbacks.onTimeout,
    };

    if (callbacks.onAbort) wrapped.onAbort = callbacks.onAbort;
    if (onProgress) {
      wrapped.onProgress = (stats, loadedContext, data, networkDetails) => {
        const out = filter.push(toUint8Array(data));
        if (out.byteLength === 0) return;
        onProgress(stats, loadedContext, exactArrayBuffer(out), networkDetails);
      };
    }

    this.inner.load(context, config, wrapped);
  }

  private loadSpokenAudioSegment(
    context: FragmentLoaderContext,
    config: LoaderConfiguration,
    callbacks: LoaderCallbacks<FragmentLoaderContext>,
  ): void {
    const { onProgress } = callbacks;
    const { preferredAudioLang } = this;
    const spoken = createSpokenAudioGate(preferredAudioLang);
    const emitSpoken = (
      stats: LoaderStats,
      loadedContext: FragmentLoaderContext,
      bytes: Uint8Array,
      networkDetails: Parameters<
        NonNullable<LoaderCallbacks<FragmentLoaderContext>["onProgress"]>
      >[3],
    ) => {
      if (!onProgress || bytes.byteLength === 0) return;
      onProgress(stats, loadedContext, exactArrayBuffer(bytes), networkDetails);
    };

    this.inner.load(context, config, {
      ...callbacks,
      ...(onProgress && {
        onProgress: (stats, loadedContext, data, networkDetails) => {
          const result = spoken.push(toUint8Array(data));
          if (result.type === "original") {
            onProgress(stats, loadedContext, data, networkDetails);
            return;
          }
          if (result.type === "bytes") {
            emitSpoken(stats, loadedContext, result.bytes, networkDetails);
          }
        },
      }),
      onSuccess: (response, stats, loadedContext, networkDetails) => {
        if (!onProgress) {
          const bytes = binaryBytes(response.data);
          const rewritten = bytes
            ? rewriteSpokenAudioPayload(bytes, preferredAudioLang)
            : null;
          if (rewritten) response.data = exactArrayBuffer(rewritten);
        } else {
          emitSpoken(stats, loadedContext, spoken.flush(), networkDetails);
        }
        callbacks.onSuccess(response, stats, loadedContext, networkDetails);
      },
    });
  }

  private loadDolbySegment(
    context: FragmentLoaderContext,
    config: LoaderConfiguration,
    callbacks: LoaderCallbacks<FragmentLoaderContext>,
  ): void {
    const needsFallback = () =>
      this.inner.getResponseHeader?.(DOLBY_FALLBACK_HEADER) === "1";
    const signal = this.conversion.signal;
    const chunks: Uint8Array[] = [];
    let size = 0;
    const { onProgress } = callbacks;
    const { preferredAudioLang } = this;
    const spoken = createSpokenAudioGate(preferredAudioLang);
    const emitSpoken = (
      stats: LoaderStats,
      loadedContext: FragmentLoaderContext,
      bytes: Uint8Array,
      networkDetails: Parameters<
        NonNullable<LoaderCallbacks<FragmentLoaderContext>["onProgress"]>
      >[3],
    ) => {
      if (!onProgress || bytes.byteLength === 0) return;
      onProgress(stats, loadedContext, exactArrayBuffer(bytes), networkDetails);
    };

    this.inner.load(context, config, {
      ...callbacks,
      ...(onProgress && {
        onProgress: (stats, loadedContext, data, networkDetails) => {
          if (needsFallback()) {
            // FetchLoader exposes response headers before emitting bytes. Keep
            // Dolby out of the demuxer while ordinary fragments still stream.
            const chunk = toUint8Array(data);
            size += chunk.byteLength;
            if (size <= DOLBY_SEGMENT_LIMIT) chunks.push(chunk);
            return;
          }

          const result = spoken.push(toUint8Array(data));
          if (result.type === "original") {
            onProgress(stats, loadedContext, data, networkDetails);
            return;
          }
          if (result.type === "bytes") {
            emitSpoken(stats, loadedContext, result.bytes, networkDetails);
          }
        },
      }),
      onSuccess: (response, stats, loadedContext, networkDetails) => {
        if (!needsFallback()) {
          if (!onProgress) {
            const bytes = binaryBytes(response.data);
            const rewritten = bytes
              ? rewriteSpokenAudioPayload(bytes, preferredAudioLang)
              : null;
            if (rewritten) response.data = exactArrayBuffer(rewritten);
          } else {
            emitSpoken(stats, loadedContext, spoken.flush(), networkDetails);
          }
          callbacks.onSuccess(response, stats, loadedContext, networkDetails);
          return;
        }

        const fail = () => {
          if (signal.aborted) return;
          callbacks.onError(
            { code: 0, text: "Browser audio conversion failed" },
            loadedContext,
            networkDetails,
            stats,
          );
        };
        const bytes = binaryBytes(response.data);
        const inputSize = bytes?.byteLength || size;
        if (!inputSize || inputSize > DOLBY_SEGMENT_LIMIT) {
          fail();
          return;
        }

        const input = bytes?.byteLength
          ? exactArrayBuffer(bytes)
          : concatUint8(chunks);
        void transcodeDolbyInBrowser(input, signal).then((output) => {
          if (signal.aborted) return;
          response.data = output;
          onProgress?.(stats, loadedContext, output, networkDetails);
          callbacks.onSuccess(response, stats, loadedContext, networkDetails);
        }, fail);
      },
    });
  }
}

export class InbandPlaylistLoader extends HlsLoaderDelegate<PlaylistLoaderContext> {
  private sniffLoader: Loader<LoaderContext> | null = null;

  private aborted = false;

  private delivered = false;

  load(
    context: PlaylistLoaderContext,
    config: LoaderConfiguration,
    callbacks: LoaderCallbacks<PlaylistLoaderContext>,
  ): void {
    this.inner.load(context, config, {
      onSuccess: (response, stats, loadedContext, networkDetails) => {
        if (this.aborted) return;
        this.onPlaylist(
          response,
          stats,
          loadedContext,
          networkDetails,
          callbacks,
          config,
        );
      },
      onError: callbacks.onError,
      onTimeout: callbacks.onTimeout,
      ...(callbacks.onAbort ? { onAbort: callbacks.onAbort } : {}),
      ...(callbacks.onProgress ? { onProgress: callbacks.onProgress } : {}),
    });
  }

  abort(): void {
    this.aborted = true;
    this.sniffLoader?.abort();
    this.sniffLoader = null;
    super.abort();
  }

  destroy(): void {
    this.aborted = true;
    const sniff = this.sniffLoader;
    this.sniffLoader = null;
    sniff?.destroy();
    super.destroy();
  }

  private deliver(
    callbacks: LoaderCallbacks<PlaylistLoaderContext>,
    response: LoaderResponse,
    stats: LoaderStats,
    context: PlaylistLoaderContext,
    networkDetails: Parameters<
      LoaderCallbacks<PlaylistLoaderContext>["onSuccess"]
    >[3],
  ): void {
    if (this.aborted || this.delivered) return;
    this.delivered = true;
    this.sniffLoader = null;
    callbacks.onSuccess(response, stats, context, networkDetails);
  }

  private onPlaylist(
    response: LoaderResponse,
    stats: LoaderStats,
    context: PlaylistLoaderContext,
    networkDetails: Parameters<
      LoaderCallbacks<PlaylistLoaderContext>["onSuccess"]
    >[3],
    callbacks: LoaderCallbacks<PlaylistLoaderContext>,
    config: LoaderConfiguration,
  ): void {
    const text = response.data;
    if (typeof text !== "string") {
      this.deliver(callbacks, response, stats, context, networkDetails);
      return;
    }

    const pid = selectedInbandAudioPid(context.url);
    if (pid != null) {
      response.data = rewriteMediaPlaylistAudioQuery(text, context.url, pid);
      this.deliver(callbacks, response, stats, context, networkDetails);
      return;
    }

    if (!shouldSniffInbandAudio(text, context.url) || this.aborted) {
      this.deliver(callbacks, response, stats, context, networkDetails);
      return;
    }

    const uri = firstPlaylistUri(text);
    const segmentUrl = uri ? resolveSegmentUrl(uri, context.url) : null;
    if (!segmentUrl) {
      this.deliver(callbacks, response, stats, context, networkDetails);
      return;
    }

    this.sniffFirstSegment(
      segmentUrl,
      context,
      response,
      text,
      stats,
      networkDetails,
      callbacks,
      config,
    );
  }

  private sniffFirstSegment(
    segmentUrl: string,
    context: PlaylistLoaderContext,
    response: LoaderResponse,
    text: string,
    stats: LoaderStats,
    networkDetails: Parameters<
      LoaderCallbacks<PlaylistLoaderContext>["onSuccess"]
    >[3],
    callbacks: LoaderCallbacks<PlaylistLoaderContext>,
    config: LoaderConfiguration,
  ): void {
    if (this.aborted) return;

    const finish = (): void => {
      this.deliver(callbacks, response, stats, context, networkDetails);
    };
    const fail = (): void => {
      if (this.aborted || this.delivered) return;
      response.data = text;
      finish();
    };

    const loadSniff = (ranged: boolean): void => {
      if (this.aborted || this.delivered) return;

      const sniffContext: LoaderContext = {
        url: segmentUrl,
        responseType: "arraybuffer",
      };
      if (ranged) {
        sniffContext.rangeStart = 0;
        sniffContext.rangeEnd = INBAND_SNIFF_BYTES;
      }
      if (context.headers) sniffContext.headers = context.headers;

      const sniffLoader = createHlsLoader(this.hlsConfig);
      this.sniffLoader = sniffLoader;
      if (this.aborted) {
        sniffLoader.abort();
        this.sniffLoader = null;
        return;
      }

      const retryWithoutRange = (): void => {
        if (this.aborted || this.delivered) return;
        if (!ranged) {
          fail();
          return;
        }
        loadSniff(false);
      };

      sniffLoader.load(sniffContext, config, {
        onSuccess: (sniffResponse) => {
          if (this.aborted || this.delivered) return;
          try {
            const bytes = binaryBytes(sniffResponse.data);
            if (!bytes) {
              retryWithoutRange();
              return;
            }
            const tracks = tracksFromTransportSniff(bytes);
            const master = buildInbandAudioMaster(context.url, tracks);
            if (typeof master === "string") {
              response.data = master;
              finish();
              return;
            }
            // A parsed PMT with fewer than two spoken languages is the file.
            // An empty read is a PNG head or a range the server did not unwrap.
            if (ranged && tracks.length === 0) {
              loadSniff(false);
              return;
            }
          } catch {
            if (ranged) {
              loadSniff(false);
              return;
            }
            response.data = text;
          }
          finish();
        },
        onError: () => {
          retryWithoutRange();
        },
        onTimeout: () => {
          retryWithoutRange();
        },
      });
    };

    loadSniff(true);
  }
}

export const createInbandAudioLoaders = (options?: {
  preferredAudioLang?: string | null;
}): {
  fLoader: FragmentLoaderConstructor;
  pLoader: PlaylistLoaderConstructor;
} => {
  const preferredAudioLang = options?.preferredAudioLang?.trim() || "en";

  class PreferredInbandFragmentLoader extends InbandFragmentLoader {
    constructor(config: HlsConfig) {
      super(config);
      this.preferredAudioLang = preferredAudioLang;
    }
  }

  return {
    fLoader: PreferredInbandFragmentLoader,
    pLoader: InbandPlaylistLoader,
  };
};
