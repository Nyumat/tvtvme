/** Mirrors calluspirates/web/src/lib/playback.ts */

import {
  browserCodecRank,
  companionProgressiveTranscodePath,
  isForeignOnlyReleaseName,
  isProgressiveTranscodePath,
  isTooHeavyForBrowserPlayback,
} from "@calluspirates/shared";

import type { DirectStream } from "./types";
import {
  pickTrackIndexByLanguage,
  trackMatchesLanguage,
  isJapaneseAudioPreference,
} from "./track-matching";

export { isForeignOnlyReleaseName };

export type DirectPlaybackEngine = "movi" | "vidstack-hls" | "vidstack-direct";

export type DirectEngineSelectionOptions = {
  userPlayerEngine?: "vidstack" | "movi";
};

type StreamNameFields = {
  name: string;
  fileName?: string;
  size?: number | string;
};

function streamNameBlob(stream: StreamNameFields): string {
  return `${stream.fileName ?? ""} ${stream.name}`.toLowerCase();
}

export const looksLikeHeavyMoviRemux = (stream: StreamNameFields): boolean =>
  /remux|complete\.bluray/i.test(streamNameBlob(stream));

const SPOKEN_RELEASE_CODE: Record<string, string> = {
  en: "en",
  eng: "en",
  english: "en",
  ita: "it",
  italian: "it",
  fre: "fr",
  fra: "fr",
  french: "fr",
  truefrench: "fr",
  vf: "fr",
  spa: "es",
  spanish: "es",
  castellano: "es",
  latino: "es",
  ger: "de",
  deu: "de",
  german: "de",
  hin: "hi",
  hindi: "hi",
  por: "pt",
  portuguese: "pt",
  rus: "ru",
  russian: "ru",
  jpn: "ja",
  jap: "ja",
  japanese: "ja",
  kor: "ko",
  korean: "ko",
  chi: "zh",
  zho: "zh",
  chinese: "zh",
  ara: "ar",
  arabic: "ar",
  tur: "tr",
  turkish: "tr",
  pol: "pl",
  polish: "pl",
};

/**
 * Spoken language written on a release name. `dubbed` with no foreign token
 * is the English dub. An unlabeled name stays unknown.
 */
export const releaseSpokenLanguageCode = (value: string): string | null => {
  const tokens = value.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  let english = false;
  let dubbed = false;
  let foreign: string | null = null;
  for (const token of tokens) {
    if (token === "dubbed" || token === "dub") dubbed = true;
    const code = SPOKEN_RELEASE_CODE[token];
    if (!code) continue;
    if (code === "en") english = true;
    else if (!foreign) foreign = code;
  }
  if (english || (dubbed && !foreign)) return "en";
  return foreign;
};

// Release names use ".", "_", and "-" as separators. `\b` treats "_" as a word char.
const boundedReleaseToken = (body: string): RegExp =>
  new RegExp(`(?:^|[^a-z0-9])(?:${body})(?:[^a-z0-9]|$)`, "i");

const UHD_RELEASE_TOKEN = boundedReleaseToken("2160p|4k|uhd");
const HDR_BROWSER_TOKEN = boundedReleaseToken(
  "hdr(?:10\\+?|10plus)?|dv|dovi|dolby[\\s._-]*vision",
);
const HEVC_BROWSER_TOKEN = boundedReleaseToken("hevc|x265|h\\.?265|av1");
const HEAVY_SIZE_TOKEN = boundedReleaseToken(
  "2160p|4k|uhd|hevc|x265|h\\.?265|av1|truehd|dts|atmos",
);

/** Remux, or UHD plus HDR/HEVC/AV1. Size is often 0, so the name is enough. */
export const looksLikeHeavyBrowserFile = (
  stream: StreamNameFields,
): boolean => {
  if (looksLikeHeavyMoviRemux(stream)) {
    return true;
  }
  const blob = streamNameBlob(stream);
  return (
    UHD_RELEASE_TOKEN.test(blob) &&
    (HDR_BROWSER_TOKEN.test(blob) || HEVC_BROWSER_TOKEN.test(blob))
  );
};

const isHeavyBrowserDecode = (
  stream: StreamNameFields & {
    transcodeProfile?: DirectStream["transcodeProfile"];
  },
): boolean => {
  if (looksLikeHeavyBrowserFile(stream)) {
    return true;
  }
  if (
    stream.transcodeProfile === "heavy" ||
    stream.transcodeProfile === "ultra"
  ) {
    return true;
  }
  const blob = streamNameBlob(stream);
  const size = typeof stream.size === "number" ? stream.size : 0;
  const gb = size / 1e9;
  if (gb >= 15 && HEAVY_SIZE_TOKEN.test(blob)) {
    return true;
  }
  return isTooHeavyForBrowserPlayback({
    name: stream.name,
    fileName: stream.fileName,
    size: stream.size,
  });
};

function canUseMoviEngine(stream: DirectStream): boolean {
  if (looksLikeHeavyBrowserFile(stream)) {
    return false;
  }
  if (!isHeavyBrowserDecode(stream)) {
    return true;
  }
  return !stream.fallbackUrl;
}

export const pickEnglishMoviLang = (
  tracks: ReadonlyArray<{ lang: string; label: string }>,
): string | null => {
  const scored = tracks
    .map((track) => {
      const hay = `${track.lang} ${track.label}`.trim();
      let score = 0;
      if (/\bdub\b/i.test(hay)) {
        score = 3;
      } else if (/\b(en|eng|english)\b/i.test(hay)) {
        score = 2;
      }
      return { lang: track.lang, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);

  return scored[0]?.lang ?? null;
};

const ENGLISH_MUXED_TRACK = /\b(?:en|eng|english)\b/i;

/** Muxed MKV/MP4 audio. External `getAudioLangs()` does not see these tracks. */
export function pickMuxedAudioTrackId(
  tracks: ReadonlyArray<{
    id: number;
    language?: string | null;
    label?: string | null;
  }>,
  preferredAudioLang?: string | null,
): number | null {
  let bestId: number | null = null;
  let bestScore = 0;

  for (const track of tracks) {
    const hay = `${track.language ?? ""} ${track.label ?? ""}`;
    let score = 0;
    if (
      preferredAudioLang &&
      trackMatchesLanguage(
        {
          language: track.language,
          label: track.label,
          lang: track.language,
        },
        preferredAudioLang,
      )
    ) {
      score = 4;
    } else if (ENGLISH_MUXED_TRACK.test(hay)) {
      score = /\bdub\b/i.test(hay) ? 3 : 2;
    }
    if (score > 0 && /\bcommentary\b/i.test(hay)) {
      score -= 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestId = track.id;
    }
  }

  return bestId;
}

export const pickMoviTrackPrefs = (
  audioTracks: ReadonlyArray<{ lang: string; label: string }>,
  subtitleTracks: ReadonlyArray<{ lang: string; label: string }>,
  preferredAudioLang?: string | null,
): { audioLang: string | null; subtitleLang: string | null } => {
  if (preferredAudioLang) {
    const preferredIndex = pickTrackIndexByLanguage(
      audioTracks,
      preferredAudioLang,
    );
    const audioLang =
      preferredIndex != null
        ? (audioTracks[preferredIndex]?.lang ?? null)
        : pickEnglishMoviLang(audioTracks);
    const audioIsEnglish =
      audioLang != null && trackMatchesLanguage({ lang: audioLang }, "english");
    const wantEnglishSubs =
      isJapaneseAudioPreference(preferredAudioLang) || !audioIsEnglish;

    return {
      audioLang,
      subtitleLang: wantEnglishSubs
        ? pickEnglishMoviLang(subtitleTracks)
        : null,
    };
  }

  const englishAudio = pickEnglishMoviLang(audioTracks);
  if (englishAudio) {
    return { audioLang: englishAudio, subtitleLang: null };
  }

  return {
    audioLang: null,
    subtitleLang: pickEnglishMoviLang(subtitleTracks),
  };
};

type RankedDirectScrapeStream = StreamNameFields & {
  playback?: "hls" | "direct" | "extended";
  browserPlayable?: boolean;
  size?: number;
  resolution?: string;
};

const DIRECT_HEIGHT_TOKEN = boundedReleaseToken("2160p|1080p|720p|4k|uhd");

/** A release name or resolution label that names 720p or taller. */
export const hasDirectPlaybackHeight = (
  stream: StreamNameFields & { resolution?: string },
): boolean => {
  const resolution = (stream.resolution ?? "").toLowerCase();
  return (
    DIRECT_HEIGHT_TOKEN.test(resolution) ||
    DIRECT_HEIGHT_TOKEN.test(streamNameBlob(stream))
  );
};

const isBrowserDirectMp4 = (stream: RankedDirectScrapeStream): boolean =>
  stream.playback === "direct" && stream.browserPlayable === true;

const orderDirectScrapeGroup = <T extends RankedDirectScrapeStream>(
  ranked: readonly T[],
): T[] => {
  const directMp4 = ranked.filter(isBrowserDirectMp4);
  const extended = ranked.filter((stream) => !isBrowserDirectMp4(stream));
  const light: T[] = [];
  const heavy: T[] = [];

  for (const stream of extended) {
    // UHD HDR/HEVC stays behind light encodes even when size is missing.
    if (looksLikeHeavyBrowserFile(stream)) {
      heavy.push(stream);
    } else {
      light.push(stream);
    }
  }

  const bySize = (left: T, right: T) =>
    (left.size && left.size > 0 ? left.size : Number.MAX_SAFE_INTEGER) -
    (right.size && right.size > 0 ? right.size : Number.MAX_SAFE_INTEGER);
  // A smaller HEVC file still has to be reencoded before the playlist returns.
  // H.264 can be copied, so codec comes before file size.
  const byCodecThenSize = (left: T, right: T) => {
    const codecDelta =
      browserCodecRank(streamNameBlob(left)) -
      browserCodecRank(streamNameBlob(right));
    if (codecDelta !== 0) return codecDelta;
    return bySize(left, right);
  };
  light.sort(byCodecThenSize);
  heavy.sort(bySize);
  return [...directMp4, ...light, ...heavy];
};

export const orderDirectStreamsForScrape = <T extends RankedDirectScrapeStream>(
  ranked: readonly T[],
  preferMultiTrack: boolean,
  preferEnglish = false,
): T[] => {
  if (preferEnglish && !preferMultiTrack) {
    const light: T[] = [];
    const late: T[] = [];
    for (const stream of ranked) {
      if (
        looksLikeHeavyMoviRemux(stream) ||
        looksLikeHeavyBrowserFile(stream)
      ) {
        late.push(stream);
      } else {
        light.push(stream);
      }
    }
    const bySpoken = (streams: readonly T[]): T[] => {
      const english: T[] = [];
      const untagged: T[] = [];
      const foreign: T[] = [];
      for (const stream of streams) {
        const code = releaseSpokenLanguageCode(streamNameBlob(stream));
        // "Original Eng" with no 720p/1080p label is not a file we can start.
        // Call Us Pirates ranks that below a 1080p H.264 encode.
        if (code === "en" && hasDirectPlaybackHeight(stream)) english.push(stream);
        else if (code && code !== "en") foreign.push(stream);
        else untagged.push(stream);
      }
      return [english, untagged, foreign].flatMap(orderDirectScrapeGroup);
    };
    return [...bySpoken(light), ...bySpoken(late)];
  }

  if (preferMultiTrack) {
    const directMp4 = ranked.filter(isBrowserDirectMp4);
    const extendedOrdered = orderDirectScrapeGroup(
      ranked.filter((stream) => !isBrowserDirectMp4(stream)),
    );
    const multi = extendedOrdered.filter(looksLikeMultiTrackStream);
    const rest = extendedOrdered.filter(
      (stream) => !looksLikeMultiTrackStream(stream),
    );
    return [...multi, ...rest, ...directMp4];
  }

  // English and untagged encodes before foreign dubs. Remuxes stay behind both.
  const encode: T[] = [];
  const foreignEncode: T[] = [];
  const remux: T[] = [];
  const foreignRemux: T[] = [];
  for (const stream of ranked) {
    const foreignOnly = isForeignOnlyReleaseName(streamNameBlob(stream));
    if (looksLikeHeavyMoviRemux(stream)) {
      (foreignOnly ? foreignRemux : remux).push(stream);
    } else {
      (foreignOnly ? foreignEncode : encode).push(stream);
    }
  }

  return [encode, foreignEncode, remux, foreignRemux].flatMap(
    orderDirectScrapeGroup,
  );
};

export function looksLikeMultiTrackStream(stream: StreamNameFields): boolean {
  const blob = streamNameBlob(stream);
  return (
    /\bmulti(?:ple)?(?:[.\-_ ]?(?:audio|audios|sub|subs|subtitle|subtitles|lang|langs|language|languages))?\b/.test(
      blob,
    ) ||
    /\bdual[.\-_ ]?(?:audio|audios|sub|subs|subtitle|subtitles|lang|langs)\b/.test(
      blob,
    ) ||
    /\b(?:ja|jpn|jp|jap|japanese)[.\-_ +/&]+(?:en|eng|english)\b/.test(blob) ||
    /\b(?:en|eng|english)[.\-_ +/&]+(?:ja|jpn|jp|jap|japanese)\b/.test(blob)
  );
}

function looksLikeMkvStream(stream: StreamNameFields): boolean {
  return /\.mkv(?:[?#]|$)/i.test(streamNameBlob(stream));
}

export function shouldRetainMoviEngine(
  stream: StreamNameFields & {
    playbackHint?: DirectStream["playbackHint"];
    size?: number | string;
  },
): boolean {
  // Call Us Pirates stays on Movi for an MKV. Falling through to the
  // MediaFlow playlist leaves the player on Direct with no video src.
  if (looksLikeMkvStream(stream)) {
    return true;
  }
  if (isHeavyBrowserDecode(stream)) {
    return false;
  }
  if (stream.playbackHint === "movi-first") {
    return true;
  }
  return looksLikeMultiTrackStream(stream);
}

/** True when client-side movi decode should be the first engine tried. */
export function prefersMoviFirstEngine(stream: DirectStream): boolean {
  if (isHeavyBrowserDecode(stream)) {
    return false;
  }
  if (stream.playbackHint === "movi-first") {
    return true;
  }
  return looksLikeMultiTrackStream(stream);
}

/** Browser-native direct mp4 — starts quickly without movi or server transcode. */
export function isFastStartDirectStream(
  stream: DirectStream | null | undefined,
): boolean {
  return Boolean(stream?.browserPlayable && stream.playback === "direct");
}

function addVidstackTranscodeCandidates(
  stream: DirectStream,
  add: (engine: DirectPlaybackEngine) => void,
): void {
  if (!stream.fallbackUrl) {
    return;
  }
  if (isClientProgressiveTranscodePath(stream.fallbackUrl)) {
    add("vidstack-direct");
    return;
  }
  add("vidstack-hls");
  if (clientCompanionProgressiveTranscodePath(stream.fallbackUrl)) {
    add("vidstack-direct");
  }
}

function toRoutingTranscodePath(path: string): string {
  return path.replace("/api/direct/transcode/", "/api/transcode/");
}

function isClientProgressiveTranscodePath(path: string): boolean {
  return isProgressiveTranscodePath(toRoutingTranscodePath(path));
}

export function isDirectProgressiveTranscodePath(path: string): boolean {
  return isClientProgressiveTranscodePath(path);
}

function clientCompanionProgressiveTranscodePath(
  transcodePath: string,
): string | null {
  return companionProgressiveTranscodePath(
    toRoutingTranscodePath(transcodePath),
  );
}

const engineLabel = (
  engine: DirectPlaybackEngine,
  sourceUrl?: string,
): string => {
  if (engine === "movi") return "Client decode";
  if (engine === "vidstack-hls") return "HLS transcode";
  if (sourceUrl && isClientProgressiveTranscodePath(sourceUrl)) {
    return "Progressive transcode";
  }
  return "Direct";
};

export const playbackEngineLabel = engineLabel;

function shouldTryMoviBeforeVidstack(
  stream: DirectStream,
  options?: DirectEngineSelectionOptions,
): boolean {
  if (isHeavyBrowserDecode(stream)) {
    return false;
  }
  if (!canUseMoviEngine(stream)) {
    return false;
  }
  if (stream.playbackHint === "movi-first") {
    return true;
  }
  // Light mkv starts in the browser, same as Call Us Pirates. An hls-first
  // hint would otherwise wait on a MediaFlow playlist before the first frame.
  if (
    stream.playback === "extended" &&
    looksLikeMkvStream(stream) &&
    supportsWebCodecs()
  ) {
    return true;
  }
  if (stream.playbackHint === "hls-first") {
    return false;
  }
  if (options?.userPlayerEngine !== "movi") {
    return false;
  }
  if (prefersMoviFirstEngine(stream)) {
    return true;
  }
  return (
    stream.playback === "extended" &&
    Boolean(stream.fallbackUrl) &&
    supportsWebCodecs()
  );
}

function appendTranscodeAndMovi(
  stream: DirectStream,
  add: (engine: DirectPlaybackEngine) => void,
  options?: DirectEngineSelectionOptions,
): void {
  const addMoviEngine = () => {
    if (canUseMoviEngine(stream)) {
      add("movi");
    }
  };
  const addTranscode = () => addVidstackTranscodeCandidates(stream, add);

  if (shouldTryMoviBeforeVidstack(stream, options)) {
    addMoviEngine();
    addTranscode();
  } else {
    addTranscode();
    addMoviEngine();
  }
}

function buildEngineCandidates(
  stream: DirectStream,
  options?: DirectEngineSelectionOptions,
): DirectPlaybackEngine[] {
  const candidates: DirectPlaybackEngine[] = [];
  const add = (engine: DirectPlaybackEngine) => {
    if (!candidates.includes(engine)) candidates.push(engine);
  };
  const addMovi = () => {
    if (canUseMoviEngine(stream)) {
      add("movi");
    }
  };

  if (stream.playback === "hls" || stream.url.includes(".m3u8")) {
    add("vidstack-hls");
    return candidates;
  }

  if (stream.playback === "direct") {
    if (looksLikeMultiTrackStream(stream)) {
      if (shouldTryMoviBeforeVidstack(stream, options)) {
        addMovi();
        add("vidstack-direct");
        if (stream.fallbackUrl) add("vidstack-hls");
      } else {
        add("vidstack-direct");
        if (stream.fallbackUrl) add("vidstack-hls");
        addMovi();
      }
      return candidates;
    }
    add("vidstack-direct");
    if (stream.fallbackUrl) add("vidstack-hls");
    return candidates;
  }

  if (stream.playback === "extended") {
    if (stream.fallbackUrl) {
      appendTranscodeAndMovi(stream, add, options);
      return candidates;
    }
    addMovi();
    return candidates;
  }

  if (stream.browserPlayable !== false) {
    add("vidstack-direct");
  }
  if (stream.fallbackUrl) {
    addVidstackTranscodeCandidates(stream, add);
  } else if (
    supportsWebCodecs() ||
    looksLikeMkvStream(stream) ||
    looksLikeHeavyMoviRemux(stream)
  ) {
    addMovi();
  }
  if (candidates.length === 0 && stream.url) {
    addMovi();
  }
  return candidates;
}

export function supportsWebCodecs(): boolean {
  return typeof VideoDecoder !== "undefined";
}

export function selectInitialEngine(
  stream: DirectStream,
  options?: DirectEngineSelectionOptions,
): DirectPlaybackEngine | null {
  return buildEngineCandidates(stream, options)[0] ?? null;
}

export function isStreamPlayable(stream: DirectStream): boolean {
  return Boolean(stream.url) && selectInitialEngine(stream) !== null;
}

export function nextFallbackEngine(
  stream: DirectStream,
  current: DirectPlaybackEngine,
  tried?: ReadonlySet<DirectPlaybackEngine>,
  options?: DirectEngineSelectionOptions,
): DirectPlaybackEngine | null {
  if (current === "movi" && shouldRetainMoviEngine(stream)) {
    return null;
  }
  const excluded = new Set(tried);
  excluded.add(current);
  return (
    buildEngineCandidates(stream, options).find((c) => !excluded.has(c)) ?? null
  );
}

export function engineSourceUrl(
  stream: DirectStream,
  engine: DirectPlaybackEngine,
): string {
  if (engine === "vidstack-hls") {
    return stream.fallbackUrl ?? stream.url;
  }
  if (engine === "vidstack-direct" && stream.fallbackUrl) {
    if (isClientProgressiveTranscodePath(stream.fallbackUrl)) {
      return stream.fallbackUrl;
    }
    const progressive = clientCompanionProgressiveTranscodePath(
      stream.fallbackUrl,
    );
    if (progressive) {
      return progressive;
    }
  }
  return stream.url;
}

export function engineStreamKind(
  engine: DirectPlaybackEngine,
  sourceUrl?: string,
): "hls" | "mp4" {
  if (engine === "vidstack-hls") {
    return "hls";
  }
  if (engine === "vidstack-direct") {
    return "mp4";
  }
  if (sourceUrl?.includes("/transcode/")) {
    return "hls";
  }
  return "mp4";
}

export function openDownloadUrl(stream: DirectStream): string {
  const path = stream.url.startsWith("http")
    ? stream.url
    : `${window.location.origin}${stream.url}`;
  return path;
}

export function playbackEngineCandidates(
  stream: DirectStream,
  options?: DirectEngineSelectionOptions,
): DirectPlaybackEngine[] {
  return buildEngineCandidates(stream, options);
}

export function toDirectStream(input: {
  url: string;
  fallbackUrl?: string;
  playback?: DirectStream["playback"];
  browserPlayable?: boolean;
  name?: string;
  fileName?: string;
  size?: number | string;
  hash?: string;
  playbackHint?: DirectStream["playbackHint"];
  transcodeProfile?: DirectStream["transcodeProfile"];
  notWebReady?: boolean;
}): DirectStream {
  return {
    name: input.name ?? "Stream",
    resolution: "",
    size: input.size ?? 0,
    url: input.url,
    playback: input.playback,
    fallbackUrl: input.fallbackUrl,
    cached: true,
    hash: input.hash ?? input.url,
    fileName: input.fileName,
    browserPlayable: input.browserPlayable,
    playbackHint: input.playbackHint,
    transcodeProfile: input.transcodeProfile,
    notWebReady: input.notWebReady,
  };
}
