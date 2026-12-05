import { describe, expect, it } from "vitest";
import { resolveEffectiveSettings } from "@/lib/flags/effective-settings";
import { getDefaultSiteFlags } from "@/lib/flags/site-flags";

describe("site playback defaults", () => {
  it("starts with the configured proxy default", () => {
    expect(
      resolveEffectiveSettings(getDefaultSiteFlags()).selectedServer.id,
    ).toBe("scrape");
  });
  it("obeys iframe-only policy even when proxy is the default", () => {
    const flags = {
      ...getDefaultSiteFlags(),
      iframeModeOnly: true,
      proxyModeOnly: false,
    };
    expect(resolveEffectiveSettings(flags).selectedServer.id).not.toBe(
      "scrape",
    );
    expect(resolveEffectiveSettings(flags).noAdsMode).toBe(false);
  });
  it("obeys proxy-only policy even when iframe is the default", () => {
    const flags = {
      ...getDefaultSiteFlags(),
      iframeModeOnly: false,
      proxyModeOnly: true,
      defaultProxyPlayback: false,
    };
    expect(resolveEffectiveSettings(flags).selectedServer.id).toBe("scrape");
  });
});
