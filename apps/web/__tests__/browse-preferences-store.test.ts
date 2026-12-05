import { afterEach, describe, expect, it } from "vitest";

import { useAppSettingsStore } from "@/lib/stores/app-settings-store";
import {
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
});
