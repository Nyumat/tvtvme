import { create } from "zustand";

import {
  DEFAULT_PLAYBACK_PREFERENCES,
  type PlaybackAudioPreference,
  type PlaybackQualityPreference,
  type PlaybackPreferences,
} from "@/lib/playback/playback-preferences";
import {
  persistDisableHeroTrailersClient,
  persistDisableHoverSoundClient,
} from "@/lib/user/browse-preferences-store";
import { DEFAULT_EXPERIENCE_DEFAULTS } from "@/lib/flags/experience-defaults";
import type { CatalogCardStyle } from "@/lib/user/user-settings-types";

interface AppSettingsState extends PlaybackPreferences {
  noAdsMode: boolean;
  disableHeroTrailers: boolean;
  ambientGlow: boolean;
  disableHoverSound: boolean;
  catalogCardStyle: CatalogCardStyle;
  setNoAdsMode: (enabled: boolean) => void;
  setDisableHeroTrailers: (enabled: boolean) => void;
  setAmbientGlow: (enabled: boolean) => void;
  setDisableHoverSound: (enabled: boolean) => void;
  setCatalogCardStyle: (style: CatalogCardStyle) => void;
  setPlaybackAudio: (audio: PlaybackAudioPreference) => void;
  setPlaybackQuality: (quality: PlaybackQualityPreference) => void;
  setPlaybackEnglishSubtitles: (enabled: boolean) => void;
}

export const getPlaybackPreferences = (): PlaybackPreferences => {
  const state = useAppSettingsStore.getState();
  return {
    playbackAudio: state.playbackAudio,
    playbackQuality: state.playbackQuality,
    playbackEnglishSubtitles: state.playbackEnglishSubtitles,
  };
};

export type {
  PlaybackAudioPreference,
  PlaybackQualityPreference,
  PlaybackPreferences,
} from "@/lib/playback/playback-preferences";

export const useAppSettingsStore = create<AppSettingsState>()((set) => ({
  ...DEFAULT_PLAYBACK_PREFERENCES,
  noAdsMode: false,
  disableHeroTrailers: false,
  ambientGlow: DEFAULT_EXPERIENCE_DEFAULTS.ambientGlow,
  disableHoverSound: true,
  catalogCardStyle: DEFAULT_EXPERIENCE_DEFAULTS.catalogCardStyle,
  setNoAdsMode: (enabled) => set({ noAdsMode: enabled }),
  setDisableHeroTrailers: (enabled) => {
    persistDisableHeroTrailersClient(enabled);
    set({ disableHeroTrailers: enabled });
  },
  setAmbientGlow: (enabled) => {
    set({ ambientGlow: enabled });
  },
  setDisableHoverSound: (enabled) => {
    persistDisableHoverSoundClient(enabled);
    set({ disableHoverSound: enabled });
  },
  setCatalogCardStyle: (catalogCardStyle) => {
    set({ catalogCardStyle });
  },
  setPlaybackAudio: (playbackAudio) => {
    set({ playbackAudio });
  },
  setPlaybackQuality: (playbackQuality) => {
    set({ playbackQuality });
  },
  setPlaybackEnglishSubtitles: (playbackEnglishSubtitles) => {
    set({ playbackEnglishSubtitles });
  },
}));
