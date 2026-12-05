import { describe, expect, it } from "vitest";

import { isScrapeDirectOnlyShellHostname } from "@/lib/scrape/scrape-direct-only-hosts";

describe("scrape direct-only shell hosts", () => {
  it("lists hosts that must not use gluetun", () => {
    expect(isScrapeDirectOnlyShellHostname("pressplayx.to")).toBe(true);
    expect(isScrapeDirectOnlyShellHostname("lookmovie2.la")).toBe(true);
    expect(isScrapeDirectOnlyShellHostname("ww1.goojara.to")).toBe(true);
    expect(isScrapeDirectOnlyShellHostname("nepu.io")).toBe(false);
  });
});
