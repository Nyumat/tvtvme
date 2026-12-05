import { probeHlsPlaylistBody } from "./anime/hls-sanity";
import {
  countHlsMediaRenditions,
  maxHlsVideoHeight,
} from "./hls-media-renditions";

export type HlsTrackCapabilityFields = {
  streamUrl: string;
  streamKind?: string;
  referer?: string;
  nativeAudioTrackCount?: number;
  nativeSubtitleTrackCount?: number;
  maxVideoHeight?: number;
};

const looksLikeHls = (result: HlsTrackCapabilityFields): boolean =>
  result.streamKind === "hls" || /\.m3u8(?:[?#]|$)/i.test(result.streamUrl);

export const attachHlsTrackCapabilities = async <
  T extends HlsTrackCapabilityFields,
>(
  result: T,
): Promise<T> => {
  if (
    result.nativeAudioTrackCount !== undefined &&
    result.nativeSubtitleTrackCount !== undefined &&
    result.maxVideoHeight !== undefined
  ) {
    return result;
  }

  if (!looksLikeHls(result)) {
    return result;
  }

  const body = await probeHlsPlaylistBody(
    result.streamUrl,
    result.referer ?? "",
  );
  if (!body) {
    return result;
  }

  const maxVideoHeight = maxHlsVideoHeight(body);

  return {
    ...result,
    nativeAudioTrackCount:
      result.nativeAudioTrackCount ?? countHlsMediaRenditions(body, "AUDIO"),
    nativeSubtitleTrackCount:
      result.nativeSubtitleTrackCount ??
      countHlsMediaRenditions(body, "SUBTITLES"),
    maxVideoHeight:
      result.maxVideoHeight ??
      (maxVideoHeight > 0 ? maxVideoHeight : undefined),
  };
};
