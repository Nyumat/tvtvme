import { afterEach, describe, expect, it } from "vitest";
import {
  isDirectProviderSite,
  isDirectProviderSiteHost,
} from "@/lib/scrape/calluspirates-config";

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
});

describe("calluspirates direct provider hosts", () => {
  it("allows tvtvme.com, www, and local dev hosts", () => {
    for (const host of [
      "tvtvme.com",
      "www.tvtvme.com",
      "localhost",
      "127.0.0.1",
    ]) {
      expect(isDirectProviderSiteHost(host)).toBe(true);
    }
  });

  it("rejects unrelated hosts", () => {
    expect(isDirectProviderSiteHost("example.com")).toBe(false);
  });

  it("enables Direct when APP_URL is the tvtvme.com origin", () => {
    process.env.APP_URL = "https://tvtvme.com";
    expect(isDirectProviderSite()).toBe(true);
  });
});
