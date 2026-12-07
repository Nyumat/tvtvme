/** Mirrors calluspirates/web/src/lib/playback.ts */
import { isForeignOnlyReleaseName } from "@calluspirates/shared";
import type { DirectStream } from "./types";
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
export declare const looksLikeHeavyMoviRemux: (stream: StreamNameFields) => boolean;
/**
 * Spoken language written on a release name. `dubbed` with no foreign token
 * is the English dub. An unlabeled name stays unknown.
 */
export declare const releaseSpokenLanguageCode: (value: string) => string | null;
/** Remux, or UHD plus HDR/HEVC/AV1. Size is often 0, so the name is enough. */
export declare const looksLikeHeavyBrowserFile: (stream: StreamNameFields) => boolean;
export declare const pickEnglishMoviLang: (tracks: ReadonlyArray<{
    lang: string;
    label: string;
}>) => string | null;
/** Muxed MKV/MP4 audio. External `getAudioLangs()` does not see these tracks. */
export declare function pickMuxedAudioTrackId(tracks: ReadonlyArray<{
    id: number;
    language?: string | null;
    label?: string | null;
}>, preferredAudioLang?: string | null): number | null;
export declare const pickMoviTrackPrefs: (audioTracks: ReadonlyArray<{
    lang: string;
    label: string;
}>, subtitleTracks: ReadonlyArray<{
    lang: string;
    label: string;
}>, preferredAudioLang?: string | null) => {
    audioLang: string | null;
    subtitleLang: string | null;
};
type RankedDirectScrapeStream = StreamNameFields & {
    playback?: "hls" | "direct" | "extended";
    browserPlayable?: boolean;
    size?: number;
    resolution?: string;
};
/** A release name or resolution label that names 720p or taller. */
export declare const hasDirectPlaybackHeight: (stream: StreamNameFields & {
    resolution?: string;
}) => boolean;
export declare const orderDirectStreamsForScrape: <T extends RankedDirectScrapeStream>(ranked: readonly T[], preferMultiTrack: boolean, preferEnglish?: boolean) => T[];
export declare function looksLikeMultiTrackStream(stream: StreamNameFields): boolean;
export declare function shouldRetainMoviEngine(stream: StreamNameFields & {
    playbackHint?: DirectStream["playbackHint"];
    size?: number | string;
}): boolean;
/** True when client-side movi decode should be the first engine tried. */
export declare function prefersMoviFirstEngine(stream: DirectStream): boolean;
/** Browser-native direct mp4 — starts quickly without movi or server transcode. */
export declare function isFastStartDirectStream(stream: DirectStream | null | undefined): boolean;
export declare function isDirectProgressiveTranscodePath(path: string): boolean;
export declare const playbackEngineLabel: (engine: DirectPlaybackEngine, sourceUrl?: string) => string;
export declare function supportsWebCodecs(): boolean;
export declare function selectInitialEngine(stream: DirectStream, options?: DirectEngineSelectionOptions): DirectPlaybackEngine | null;
export declare function isStreamPlayable(stream: DirectStream): boolean;
export declare function nextFallbackEngine(stream: DirectStream, current: DirectPlaybackEngine, tried?: ReadonlySet<DirectPlaybackEngine>, options?: DirectEngineSelectionOptions): DirectPlaybackEngine | null;
export declare function engineSourceUrl(stream: DirectStream, engine: DirectPlaybackEngine): string;
export declare function engineStreamKind(engine: DirectPlaybackEngine, sourceUrl?: string): "hls" | "mp4";
export declare function openDownloadUrl(stream: DirectStream): string;
export declare function playbackEngineCandidates(stream: DirectStream, options?: DirectEngineSelectionOptions): DirectPlaybackEngine[];
export declare function toDirectStream(input: {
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
}): DirectStream;
