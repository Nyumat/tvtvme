/** Shared stream ranking. H.264/AAC outranks HEVC/Opus so browser play can remux. */

import {
  isBonusPlaybackName,
  isLikelyMultiMoviePack,
} from "./titleMatchHelpers.js";

export interface StreamRankInput {
  name: string;
  resolution?: string;
  fileName?: string;
  playback?: string;
  browserPlayable?: boolean;
  size?: number | string;
}

const STEREOSCOPIC_RELEASE_PATTERN =
  /(?:^|[\s._-])(?:h(?:alf)?[\s._-]?(?:ou|sbs)|sbs|(?:ou|sbs)[\s._-]?3d|3d[\s._-]?(?:ou|sbs)|side[\s._-]?by[\s._-]?side|over[\s._-]?under|top[\s._-]?(?:and[\s._-]?)?bottom|mvc)(?=$|[\s._-])/i;

function streamNameBlob(stream: StreamRankInput): string {
  return `${stream.fileName ?? ""} ${stream.name}`.toLowerCase();
}

export function isStereoscopicRelease(value: string): boolean {
  return STEREOSCOPIC_RELEASE_PATTERN.test(value);
}

export function isCamOrTelesync(blob: string): boolean {
  const n = blob.toLowerCase();
  if (
    /\b(cam|hdcam|hdts|hd-ts|telesync|telecine|hdtscr|screener)\b/.test(n)
  ) {
    return true;
  }
  // Telesync quality tags like 1080p.TS. or .TS.XViD — not .ts/.m2ts file extensions
  if (
    /\d{3,4}p[.\-_ ]ts[.\-_ ]/i.test(n) ||
    /[.\-_ ]ts[.\-_ ](?:xvid|divx|aac|ac3|mp3|mkv|avi|x264|x265)\b/i.test(n)
  ) {
    return true;
  }
  // HDRip without a WEB/BluRay source is often a cam
  if (/\bhdrip\b/.test(n) && !/\bweb/i.test(n)) return true;
  // RGB release group + "HD" without WEB/BluRay is typically a cam
  if (
    /\brgb\b/.test(n) &&
    /\bhd\b/.test(n) &&
    !/\bweb/i.test(n) &&
    !/\bbluray\b/i.test(n)
  ) {
    return true;
  }
  return false;
}

/** Score release source from torrent/file name. Higher = better. Cam/telesync = 0. */
export function releaseQualityScore(blob: string): number {
  const n = blob.toLowerCase();
  if (isCamOrTelesync(n)) return 0;

  if (/\b(remux|complete\.bluray|blu-ray|bluray)\b/.test(n)) return 100;
  if (/\bweb-?dl\b/.test(n)) return 95;
  if (
    /\b(amzn|itunes|\bit\b|\bgplay\b|\bapple\.?tv|\bds4k\b|\bma\b|\bcore\b|\bcr\b)\b/.test(
      n,
    )
  ) {
    return 92;
  }
  if (/\bwebrip\b/.test(n)) return 85;
  if (/\b(web|webdl)\b/.test(n) && !/\bwebcam\b/.test(n)) return 80;
  if (/\bbdrip\b/.test(n)) return 75;
  if (/\bhdtv\b/.test(n)) return 55;
  if (/\bdvdrip\b/.test(n)) return 35;

  return 45;
}

export function streamResolutionRank(
  name: string,
  resolution?: string,
): number {
  const res = (resolution ?? "").toLowerCase();
  if (/\b(2160p|4k|uhd)\b/.test(res)) return 4;
  if (/\b1080p\b/.test(res)) return 3;
  if (/\b720p\b/.test(res)) return 2;
  if (/\b480p\b/.test(res)) return 1;

  const lowerName = name.toLowerCase();
  if (/\b(2160p|4k)\b/.test(lowerName)) return 4;
  if (/\b1080p\b/.test(lowerName)) return 3;
  if (/\b720p\b/.test(lowerName)) return 2;
  if (/\b480p\b/.test(lowerName)) return 1;
  return 0;
}

function isYtsOrMp4Name(blob: string): boolean {
  return (
    /\b(yts|yify)\b/.test(blob) ||
    /\.mp4\b/.test(blob) ||
    /\bmp4\b/.test(blob)
  );
}

function isX264Friendly(blob: string): boolean {
  if (/\b(hevc|x265|h\.?265|av1|remux)\b/.test(blob)) return false;
  return /\b(x264|h\.?264|avc)\b/.test(blob);
}

function isPlayable(stream: StreamRankInput): boolean {
  return (
    stream.browserPlayable === true ||
    stream.playback === "extended" ||
    stream.playback === "hls"
  );
}

function isHeavyMoviRemux(stream: StreamRankInput): boolean {
  return /\b(remux|complete\.bluray)\b/.test(streamNameBlob(stream));
}

function streamSizeBytes(stream: StreamRankInput): number {
  const raw = stream.size;
  if (typeof raw === "number" && raw > 0) return raw;
  if (typeof raw === "string") {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

function isRemuxRelease(blob: string): boolean {
  return /remux|complete\.bluray/i.test(blob);
}

/**
 * Lower is better. H.264/AAC can be copied. HEVC/Opus has to be re-encoded.
 * Names with no codec tag stay in the middle so size can still prefer a
 * small encode over a remux.
 */
export function browserCodecRank(blob: string): number {
  const hevc = /\b(x265|h\.?265|hevc|av1)\b/.test(blob);
  const h264 = /\b(x264|h\.?264|avc)\b/.test(blob);
  const aac = /\baac\b/.test(blob);
  const heavyAudio = /\b(opus|dts|truehd|atmos)\b/.test(blob);
  if (h264 && !hevc && aac && !heavyAudio) return 0;
  if (h264 && !hevc && !heavyAudio) return 1;
  if (h264 && !hevc) return 2;
  return 3;
}

/** Prefer H.264/AAC on encoded releases. Remux quality stays on the source tier. */
function encodeCodecScore(blob: string): number {
  if (isRemuxRelease(blob)) return 0;
  const hevc = /\b(x265|h\.?265|hevc)\b/.test(blob);
  const av1 = /\bav1\b/.test(blob);
  const h264 = /\b(x264|h\.?264|avc)\b/.test(blob);
  const aac = /\baac\b/.test(blob);
  const heavyAudio = /\b(opus|dts|truehd|atmos)\b/.test(blob);
  if (h264 && !hevc && !av1 && aac && !heavyAudio) return 16;
  if (h264 && !hevc && !av1 && !heavyAudio) return 12;
  if (h264 && !hevc && !av1) return 8;
  if (av1) return 6;
  if (hevc) return 4;
  if (/\b10bit\b/.test(blob) && /\b(uhd|2160p|4k)\b/.test(blob)) return 3;
  return 0;
}

/** Smaller encoded files at the same tier usually mean better compression. */
function encodeSizeEfficiencyBonus(stream: StreamRankInput, blob: string): number {
  if (isRemuxRelease(blob)) return 0;
  const bytes = streamSizeBytes(stream);
  if (bytes <= 0) return 0;
  return -bytes / 2e9;
}

function sizePlayabilityPenalty(bytes: number): number {
  if (bytes <= 0) return 0;
  const gb = bytes / 1e9;
  if (gb >= 100) return 100_000;
  if (gb >= 50) return 40_000;
  if (gb >= 25) return 15_000;
  if (gb >= 15) return 5_000;
  return 0;
}

function playbackTier(stream: StreamRankInput): number {
  if (stream.playback === "direct" && stream.browserPlayable !== false) {
    return 0;
  }
  if (stream.playback === "hls") {
    return 1;
  }
  if (stream.playback === "extended" && !isHeavyMoviRemux(stream)) {
    return 2;
  }
  if (stream.playback === "extended") {
    return 3;
  }
  return 4;
}

const FOREIGN_LANG_TOKEN =
  /^(?:ita|italian|fre|fra|french|truefrench|vf|spa|spanish|castellano|latino|ger|deu|german|hin|hindi|por|portuguese|rus|russian|jpn|jap|japanese|kor|korean|chi|zho|chinese|ara|arabic|tur|turkish|pol|polish|dut|nld|dutch|tamil|telugu|malayalam|indo|indonesian|ukr|ukrainian|heb|hebrew|swe|swedish|nor|norwegian|dan|danish|fin|finnish|hun|hungarian|cze|czech|rum|romanian|bul|bulgarian|srp|serbian|hrv|croatian|ell|greek|fas|persian|farsi|thai|vie|vietnamese)$/i;

const FOREIGN_LANG_WORD =
  /^(?:italian|french|spanish|german|hindi|portuguese|russian|japanese|korean|chinese|arabic|turkish|polish|dutch|tamil|telugu|malayalam|indonesian|ukrainian|hebrew|swedish|norwegian|danish|finnish|hungarian|czech|romanian|bulgarian|serbian|croatian|greek|persian|farsi|thai|vietnamese)$/i;

const ENGLISH_LANG_TOKEN = /^(?:en|eng|english)$/i;

const RELEASE_TAG =
  /^(?:480p|720p|1080p|2160p|4k|bluray|webrip|webdl|hdtv|dvdrip|brrip|x264|x265|h264|h265|hevc|av1|dts|aac|truehd|atmos|multi|dual|dub|sub|amzn|nf|dsnp|hmax)$/i;

const YEAR_TOKEN = /^(?:19|20)\d{2}$/;

function isReleaseTagToken(tokens: string[], index: number): boolean {
  if (index < 0 || index >= tokens.length) return false;
  const token = tokens[index];
  if (RELEASE_TAG.test(token)) return true;
  const prev = tokens[index - 1];
  const next = tokens[index + 1];
  return (
    (token === "blu" && next === "ray") ||
    (token === "ray" && prev === "blu") ||
    (token === "web" && next === "dl") ||
    (token === "dl" && prev === "web") ||
    (token === "h" && (next === "264" || next === "265")) ||
    ((token === "264" || token === "265") && prev === "h")
  );
}

function releaseTagBeside(
  tokens: string[],
  index: number,
  step: -1 | 1,
): boolean {
  let cursor = index + step;
  const token = tokens[cursor];
  if (token && YEAR_TOKEN.test(token)) cursor += step;
  return isReleaseTagToken(tokens, cursor);
}

export function isForeignOnlyReleaseName(value: string): boolean {
  const tokens = value.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  let foreign = false;
  let english = false;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (ENGLISH_LANG_TOKEN.test(token)) english = true;
    else if (FOREIGN_LANG_WORD.test(token)) {
      if (releaseTagBeside(tokens, i, -1) || releaseTagBeside(tokens, i, 1)) {
        foreign = true;
      }
    } else if (FOREIGN_LANG_TOKEN.test(token)) foreign = true;
  }
  return foreign && !english;
}

/** Lower is better: untagged/English encode, foreign encode, then remuxes. */
export function releaseLanguageBucket(stream: StreamRankInput): number {
  const blob = streamNameBlob(stream);
  const foreign = isForeignOnlyReleaseName(blob) ? 1 : 0;
  const remux = isRemuxRelease(blob) ? 2 : 0;
  return foreign + remux;
}

/** Higher score = better stream for auto-play and list ordering. */
export function streamPickScore(stream: StreamRankInput): number {
  const blob = streamNameBlob(stream);
  let score = 0;

  // Source quality dominates — WEB-DL/BluRay must beat cam/telesync
  score += releaseQualityScore(blob) * 10;

  // Resolution next — 2160p should beat 1080p at the same source tier
  score +=
    streamResolutionRank(stream.name, stream.resolution) * 100;

  // Playability and codec are tiebreakers only
  if (isPlayable(stream)) score += 50;
  if (isX264Friendly(blob)) score += 10;
  if (isYtsOrMp4Name(blob)) score += 5;
  if (isLikelyMultiMoviePack(blob)) score -= 100_000;
  score += encodeCodecScore(blob);
  score += encodeSizeEfficiencyBonus(stream, blob);
  score -= sizePlayabilityPenalty(streamSizeBytes(stream));

  return score;
}

export function compareStreamRank(
  a: StreamRankInput,
  b: StreamRankInput,
): number {
  const languageDelta = releaseLanguageBucket(a) - releaseLanguageBucket(b);
  if (languageDelta !== 0) {
    return languageDelta;
  }

  const tierDelta = playbackTier(a) - playbackTier(b);
  if (tierDelta !== 0) {
    return tierDelta;
  }

  const scoreDelta = streamPickScore(b) - streamPickScore(a);
  if (scoreDelta !== 0) {
    return scoreDelta;
  }

  const aBlob = streamNameBlob(a);
  const bBlob = streamNameBlob(b);
  if (!isRemuxRelease(aBlob) && !isRemuxRelease(bBlob)) {
    return streamSizeBytes(a) - streamSizeBytes(b);
  }

  return 0;
}

export function rankStreams<T extends StreamRankInput>(
  streams: readonly T[],
): T[] {
  return [...streams]
    .filter(
      (stream) => !isBonusPlaybackName(stream.fileName?.trim() || stream.name),
    )
    .sort(compareStreamRank);
}

export function pickBestStream<T extends StreamRankInput>(
  streams: readonly T[],
): T | null {
  return rankStreams(streams)[0] ?? null;
}
