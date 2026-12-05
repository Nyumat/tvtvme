import { describe, expect, it } from "vitest";
import { SITE_URL } from "@/lib/constants";
import { buildLiveShareUrlFromSlug } from "@/lib/live/channel-slugs";

describe("canonical site url", () => {
  it("uses the tvtvme.com apex", () => {
    expect(SITE_URL).toBe("https://tvtvme.com");
  });

  it("builds live share urls from SITE_URL", () => {
    expect(buildLiveShareUrlFromSlug("espn")).toBe(`${SITE_URL}/live?ch=espn`);
  });
});
