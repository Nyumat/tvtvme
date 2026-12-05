import type { MediaPlayerSettingClass } from "dashjs";

import {
  configureScrapeDashInstance,
  type ScrapeDashInstanceOptions,
} from "@/lib/scrape/dash-quality";

export type DashSettingsPlayer = {
  updateSettings: (settings: MediaPlayerSettingClass) => unknown;
};

export const DASH_LOG_LEVEL_NONE = 0;

export const SCRAPE_VOD_DASH_CONFIG: MediaPlayerSettingClass = {
  debug: {
    logLevel: DASH_LOG_LEVEL_NONE,
  },
  streaming: {
    // Reuse init segments across quality switches instead of fetching them again.
    cacheInitSegments: true,
    text: {
      defaultEnabled: false,
      dispatchForManualRendering: true,
    },
    cmcd: {
      enabled: false,
    },
    buffer: {
      fastSwitchEnabled: true,
      avoidCurrentTimeRangePruning: true,
    },
    // Default live delay is four segment durations and does not catch up.
    delay: {
      liveDelayFragmentCount: 2,
    },
    liveCatchup: {
      enabled: true,
      maxDrift: 4,
      playbackRate: {
        min: -0.05,
        max: 0.08,
      },
    },
    abr: {
      limitBitrateByPortal: true,
    },
  },
};

export const loadDashjsLibrary = () =>
  import("dashjs").then((module) => ({ default: module.MediaPlayer }));

/** Vidstack dash.js settings accepted by the DASH provider adapter. */
export type VidstackDashProvider = {
  config: unknown;
  library: unknown;
  onInstance: (callback: (dash: DashSettingsPlayer) => void) => unknown;
};

/**
 * Attach the scrape VOD dash.js config to a Vidstack DASH provider. Keeps
 * dash.js console noise (e.g. the benign teardown-time
 * "getAllBufferRanges exception") off the console in every Vidstack engine.
 */
export const configureVidstackDashProvider = (
  provider: VidstackDashProvider,
  options?: ScrapeDashInstanceOptions,
): (() => void) | undefined => {
  let cleanup: (() => void) | undefined;

  provider.config = SCRAPE_VOD_DASH_CONFIG;
  provider.library = loadDashjsLibrary;
  provider.onInstance((dash) => {
    cleanup?.();
    cleanup = configureScrapeDashInstance(
      dash as Parameters<typeof configureScrapeDashInstance>[0],
      options,
    );
  });

  return () => {
    cleanup?.();
    cleanup = undefined;
  };
};
