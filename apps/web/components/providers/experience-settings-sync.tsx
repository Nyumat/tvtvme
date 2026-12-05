"use client";

import { useEffect } from "react";
import {
  useFeatureFlags,
  useFeatureFlagsReady,
} from "@/components/providers/feature-flags-provider";
import { resolveExperiencePreferences } from "@/lib/flags/experience-defaults";
import { useAppSettingsStore } from "@/lib/stores/app-settings-store";
import { useEmbedServerStore } from "@/lib/stores/embed-server-store";
import { applySavedBrowsePreferences } from "@/lib/user/browse-preferences-store";

export function ExperienceSettingsSync() {
  const flags = useFeatureFlags();
  const ready = useFeatureFlagsReady();
  useEffect(() => {
    if (!ready) return;
    const resolved = applySavedBrowsePreferences(
      resolveExperiencePreferences(flags),
    );
    useAppSettingsStore.setState({
      playbackAudio: resolved.playbackAudio,
      playbackQuality: resolved.playbackQuality,
      playbackEnglishSubtitles: resolved.playbackEnglishSubtitles,
      disableHoverSound: resolved.disableHoverSound,
      disableHeroTrailers: resolved.disableHeroTrailers,
      ambientGlow: resolved.ambientGlow,
      catalogCardStyle: resolved.catalogCardStyle,
    });
    useEmbedServerStore.setState({
      vidsrcApi: resolved.vidsrcApi,
      vidnestContentType: resolved.vidnestContentType,
      animePreference: resolved.playbackAudio,
    });
    document.documentElement.dataset.catalogCardStyle =
      resolved.catalogCardStyle;
    document.documentElement.dataset.ambientGlow = resolved.ambientGlow
      ? "1"
      : "0";
  }, [flags, ready]);
  return null;
}
