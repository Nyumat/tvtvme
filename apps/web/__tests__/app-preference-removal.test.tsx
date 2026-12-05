import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getDefaultSiteFlags } from "@/lib/flags/site-flags";

const flags = getDefaultSiteFlags();
vi.mock("@/components/providers/feature-flags-provider", () => ({
  useFeatureFlags: () => flags,
  useFeatureFlagsOptional: () => flags,
  useFeatureFlagsReady: () => true,
}));

import { ExperienceSettingsSync } from "@/components/providers/experience-settings-sync";
import { useAppSettingsStore } from "@/lib/stores/app-settings-store";
import {
  usePlaybackModeStore,
  scrapeServer,
} from "@/lib/stores/playback-mode-store";
import { useEmbedServerStore } from "@/lib/stores/embed-server-store";
import { usePlayerEngine } from "@/hooks/use-movi-preview";
import {
  getSubtitleAppearance,
  setSubtitleAppearance,
} from "@/lib/playback/subtitle-appearance-storage";
import { DEFAULT_SUBTITLE_APPEARANCE } from "@/lib/playback/subtitle-appearance";
import { GET, PATCH } from "@/app/api/user/settings/route";
import { legacyStorageKey } from "@/lib/storage/legacy-key";

beforeEach(() => {
  localStorage.clear();
  useAppSettingsStore.setState(useAppSettingsStore.getInitialState());
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Unexpected preference request");
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("uses site defaults despite old browser preferences", () => {
  const catalogCardStyleKey = "tvtvme:catalog-card-style";
  const ambientGlowKey = "tvtvme:ambient-glow";
  localStorage.setItem(catalogCardStyleKey, "backdrop");
  localStorage.setItem(ambientGlowKey, "0");
  localStorage.setItem(legacyStorageKey(catalogCardStyleKey)!, "backdrop");
  localStorage.setItem(legacyStorageKey(ambientGlowKey)!, "0");
  localStorage.setItem("nyumat:playerEngine", "movi");
  document.cookie = "nf-catalog-card-style=backdrop; path=/";
  document.cookie = "nf-ambient-glow=0; path=/";
  render(<ExperienceSettingsSync />);
  const state = useAppSettingsStore.getState();
  expect(state.catalogCardStyle).toBe(
    flags.experienceDefaults.catalogCardStyle,
  );
  expect(state.ambientGlow).toBe(
    flags.ambientGlowEnabled && flags.experienceDefaults.ambientGlow,
  );
  expect(renderHook(() => usePlayerEngine()).result.current.engine).toBe(
    flags.experienceDefaults.playerEngine,
  );
  expect(fetch).not.toHaveBeenCalled();
});

it("changes playback preferences without account requests or storage writes", () => {
  const write = vi.spyOn(Storage.prototype, "setItem");
  useAppSettingsStore.getState().setPlaybackAudio("dub");
  useEmbedServerStore.getState().setVidsrcApi("2");
  usePlaybackModeStore
    .getState()
    .setSelectedServer(scrapeServer, { userInitiated: true });
  setSubtitleAppearance({ ...DEFAULT_SUBTITLE_APPEARANCE, fontSize: 150 });
  expect(getSubtitleAppearance().fontSize).toBe(150);
  expect(write).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it("shares a temporary engine switch with the player without persisting it", () => {
  const write = vi.spyOn(Storage.prototype, "setItem");
  const control = renderHook(() => usePlayerEngine());
  const player = renderHook(() => usePlayerEngine());
  act(() => control.result.current.setPlayerEngine("movi"));
  expect(player.result.current.engine).toBe("movi");
  expect(write).not.toHaveBeenCalled();
  act(() =>
    control.result.current.setPlayerEngine(
      flags.experienceDefaults.playerEngine,
    ),
  );
});

it("retires both account preference reads and writes", async () => {
  for (const handler of [GET, PATCH]) {
    const response = handler();
    expect(response.status).toBe(410);
    expect(await response.json()).not.toHaveProperty("settings");
  }
  expect(fetch).not.toHaveBeenCalled();
});
