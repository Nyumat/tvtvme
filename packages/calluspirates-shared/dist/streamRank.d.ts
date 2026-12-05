/** Shared stream ranking. H.264/AAC outranks HEVC/Opus so browser play can remux. */
export interface StreamRankInput {
    name: string;
    resolution?: string;
    fileName?: string;
    playback?: string;
    browserPlayable?: boolean;
    size?: number | string;
}
export declare function isStereoscopicRelease(value: string): boolean;
export declare function isCamOrTelesync(blob: string): boolean;
/** Score release source from torrent/file name. Higher = better. Cam/telesync = 0. */
export declare function releaseQualityScore(blob: string): number;
export declare function streamResolutionRank(name: string, resolution?: string): number;
/**
 * Lower is better. H.264/AAC can be copied. HEVC/Opus has to be re-encoded.
 * Names with no codec tag stay in the middle so size can still prefer a
 * small encode over a remux.
 */
export declare function browserCodecRank(blob: string): number;
export declare function isForeignOnlyReleaseName(value: string): boolean;
/** Lower is better: untagged/English encode, foreign encode, then remuxes. */
export declare function releaseLanguageBucket(stream: StreamRankInput): number;
/** Higher score = better stream for auto-play and list ordering. */
export declare function streamPickScore(stream: StreamRankInput): number;
export declare function compareStreamRank(a: StreamRankInput, b: StreamRankInput): number;
export declare function rankStreams<T extends StreamRankInput>(streams: readonly T[]): T[];
export declare function pickBestStream<T extends StreamRankInput>(streams: readonly T[]): T | null;
