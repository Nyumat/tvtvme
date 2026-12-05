export const VIDROCK_REFERER = "https://vidrock.net/";
export const DOLBY_SEGMENT_QUERY = "nf_dolby";
export const DOLBY_FALLBACK_HEADER = "x-tvtvme-dolby-fallback";
export const DOLBY_SEGMENT_LIMIT = 24 * 1024 * 1024;

export function dolbyToAacArgs(input: string, output: string): string[] {
  // Keeping the original transport-stream timestamps lets hls.js join
  // independently converted segments without moving the video timeline.
  return [
    "-copyts",
    "-f",
    "mpegts",
    "-i",
    input,
    "-map",
    "0:v:0?",
    "-map",
    "0:a:0",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-ac",
    "2",
    "-b:a",
    "192k",
    "-avoid_negative_ts",
    "disabled",
    "-mpegts_copyts",
    "1",
    "-f",
    "mpegts",
    output,
  ];
}
