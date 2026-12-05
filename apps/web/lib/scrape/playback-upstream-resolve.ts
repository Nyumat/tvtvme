import type { ScrapePlaybackRefresh } from "./playback-refresh";
import {
  isMegaplayPlaybackRefresh,
  isVidsrcPlaybackRefresh,
} from "./playback-refresh";
import { resolveMegaplayPlaybackUrl } from "./megaplay-playback";
import { resolveVidsrcPlaybackUrl } from "./vidsrc-playback";
import { resolveVixsrcPlaybackUrl } from "./vixsrc-playback";

export async function resolveScrapePlaybackUpstreamUrl(
  upstreamUrl: string,
  refresh: ScrapePlaybackRefresh | undefined,
  options: { force?: boolean } = {},
): Promise<string> {
  if (isVidsrcPlaybackRefresh(refresh)) {
    return resolveVidsrcPlaybackUrl(upstreamUrl, refresh, options);
  }

  if (refresh?.providerId === "vixsrc") {
    return resolveVixsrcPlaybackUrl(upstreamUrl, refresh, options);
  }

  if (isMegaplayPlaybackRefresh(refresh)) {
    return resolveMegaplayPlaybackUrl(upstreamUrl, refresh);
  }

  return upstreamUrl;
}
