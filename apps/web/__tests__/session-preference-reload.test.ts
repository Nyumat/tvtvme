import { afterEach, expect, it, vi } from "vitest";

import { legacyStorageKey } from "@/lib/storage/legacy-key";

afterEach(() => localStorage.clear());

it("ignores old subtitle storage and drops temporary changes when modules reload", async () => {
  const appearanceKey = "tvtvme.playback.subtitle-appearance";
  const offsetKey = "tvtvme.playback.subtitle-offset";
  const legacyAppearance = legacyStorageKey(appearanceKey)!;
  const legacyOffset = legacyStorageKey(offsetKey)!;
  localStorage.setItem(
    legacyAppearance,
    JSON.stringify({ textBgOpacity: 70, backdropBlur: 8 }),
  );
  localStorage.setItem(legacyOffset, JSON.stringify({ movie: { English: 5 } }));
  const appearance = await import("@/lib/playback/subtitle-appearance-storage");
  const offset = await import("@/lib/playback/subtitle-offset-storage");
  expect(appearance.SUBTITLE_APPEARANCE_STORAGE_KEY).toBe(appearanceKey);
  expect(offset.SUBTITLE_OFFSET_STORAGE_KEY).toBe(offsetKey);
  expect(localStorage.getItem(appearanceKey)).toBeNull();
  expect(localStorage.getItem(offsetKey)).toBeNull();
  expect(localStorage.getItem(legacyAppearance)).toContain("textBgOpacity");
  expect(localStorage.getItem(legacyOffset)).toContain("English");
  expect(appearance.getSubtitleAppearance().textBgOpacity).toBe(0);
  expect(appearance.getSubtitleAppearance().backdropBlur).toBe(0);
  expect(offset.getSubtitleOffset("movie", "English")).toBe(0);
  appearance.setSubtitleAppearance({
    ...appearance.getSubtitleAppearance(),
    fontSize: 150,
  });
  offset.setSubtitleOffset("movie", "English", 3);
  vi.resetModules();
  const freshAppearance = await import(
    "@/lib/playback/subtitle-appearance-storage"
  );
  const freshOffset = await import("@/lib/playback/subtitle-offset-storage");
  expect(freshAppearance.getSubtitleAppearance().fontSize).toBe(100);
  expect(freshOffset.getSubtitleOffset("movie", "English")).toBe(0);
});
