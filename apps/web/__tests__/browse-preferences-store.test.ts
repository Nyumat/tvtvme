import { afterEach, describe, expect, it } from "vitest";

import { useAppSettingsStore } from "@/lib/stores/app-settings-store";
import {
  applySavedBrowsePreferences,
  readDisableHeroTrailersClient,
  readDisableHoverSoundClient,
} from "@/lib/user/browse-preferences-store";

afterEach(() => {
  localStorage.clear();
});

describe("browse preferences persistence", () => {
  it("returns null until a preference is saved", () => {
    expect(readDisableHeroTrailersClient()).toBeNull();
    expect(readDisableHoverSoundClient()).toBeNull();
  });

  it("saves hero trailer and hover sound toggles under tvtvme: keys", () => {
    const { setDisableHeroTrailers, setDisableHoverSound } =
      useAppSettingsStore.getState();
    setDisableHeroTrailers(true);
    setDisableHoverSound(false);

    expect(localStorage.getItem("tvtvme:disable-hero-trailers")).toBe("1");
    expect(localStorage.getItem("tvtvme:disable-hover-sound")).toBe("0");
    expect(readDisableHeroTrailersClient()).toBe(true);
    expect(readDisableHoverSoundClient()).toBe(false);
  });

  it("lets saved prefs win over flag-resolved experience defaults", () => {
    const defaults = { disableHeroTrailers: false, disableHoverSound: true };
    expect(applySavedBrowsePreferences(defaults)).toEqual(defaults);

    localStorage.setItem("tvtvme:disable-hero-trailers", "1");
    localStorage.setItem("tvtvme:disable-hover-sound", "0");
    expect(applySavedBrowsePreferences(defaults)).toEqual({
      disableHeroTrailers: true,
      disableHoverSound: false,
    });
  });
});
