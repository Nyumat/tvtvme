"use client";

import { useEffect, useRef } from "react";
import {
  useFeatureFlags,
  useFeatureFlagsReady,
} from "@/components/providers/feature-flags-provider";
import { resolveEffectiveSettings } from "@/lib/flags/effective-settings";
import { useAppSettingsStore } from "@/lib/stores/app-settings-store";
import { usePlaybackModeStore } from "@/lib/stores/playback-mode-store";
import { useEmbedServerStore } from "@/lib/stores/embed-server-store";

export function AppSettingsSync() {
  const flags = useFeatureFlags();
  const ready = useFeatureFlagsReady();
  const audio = useAppSettingsStore((state) => state.playbackAudio);
  const previousPolicy = useRef<string | null>(null);
  useEffect(() => {
    useEmbedServerStore.getState().setAnimePreference(audio);
  }, [audio]);
  useEffect(() => {
    if (!ready) return;
    const current = usePlaybackModeStore.getState();
    const policyChanged =
      previousPolicy.current !== null &&
      previousPolicy.current !== flags.policyGeneration;
    previousPolicy.current = flags.policyGeneration;
    const keepChoice =
      current.playbackContextKey !== null &&
      current.hasUserSelectedPlaybackServer &&
      !policyChanged &&
      !flags.proxyModeOnly &&
      !flags.iframeModeOnly;
    if (keepChoice) return;
    const resolved = resolveEffectiveSettings(flags);
    usePlaybackModeStore.setState({
      selectedServer: resolved.selectedServer,
      hasUserSelectedPlaybackServer: false,
      policyGenerationAtChoice: flags.policyGeneration,
    });
    useAppSettingsStore.setState({ noAdsMode: resolved.noAdsMode });
  }, [flags, ready]);
  return null;
}
