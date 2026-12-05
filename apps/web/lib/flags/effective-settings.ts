import { scrapeServer } from "@/lib/stores/playback-mode-store";
import type { VideoServer } from "@/lib/stores/video-servers";
import { videoServers } from "@/lib/stores/video-servers";
import type { SiteFlags } from "@/lib/flags/site-flags";
import {
  getPlaybackModePolicy,
  isEmbedProviderEnabled,
  orderVideoServersByMenu,
} from "@/lib/flags/site-flags";

export type EffectiveSettings = {
  noAdsMode: boolean;
  disableHeroTrailers: boolean;
  selectedServer: VideoServer;
  hasUserSelectedPlaybackServer: boolean;
};

const resolveDefaultEmbedServer = (flags: SiteFlags): VideoServer => {
  const ordered = orderVideoServersByMenu(flags);
  const enabled = ordered.filter((server) =>
    isEmbedProviderEnabled(flags, server.id),
  );
  return enabled[0] ?? videoServers[0]!;
};

/** Initial playback mode always comes from site policy. Manual choices live in the player store. */
export const resolveEffectiveSettings = (
  flags: SiteFlags,
): EffectiveSettings => {
  const policy = getPlaybackModePolicy(flags);
  const proxy =
    policy === "proxy" ||
    (policy !== "iframe" &&
      (flags.defaultProxyPlayback || flags.noAdsModeDefault));
  return {
    noAdsMode: proxy,
    disableHeroTrailers:
      flags.staticHeroBackdrops ||
      flags.lockUserSettings ||
      !flags.experienceDefaults.heroTrailers,
    selectedServer: proxy ? scrapeServer : resolveDefaultEmbedServer(flags),
    hasUserSelectedPlaybackServer: false,
  };
};
