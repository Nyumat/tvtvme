import { afterEach, describe, expect, it, vi } from "vitest";

const ANALYTICS_HOST = "https://analytics.tvtvme.com";

describe("UMAMI_URL build-time switch", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("falls back to the current analytics host when unset", async () => {
    vi.stubEnv("NEXT_PUBLIC_UMAMI_URL", "");
    vi.resetModules();
    const { UMAMI_URL } = await import("@/lib/constants");
    expect(UMAMI_URL).toBe(ANALYTICS_HOST);
  });

  it("uses NEXT_PUBLIC_UMAMI_URL when it is set", async () => {
    vi.stubEnv("NEXT_PUBLIC_UMAMI_URL", "https://analytics.tvtvme.com");
    vi.resetModules();
    const { UMAMI_URL, UMAMI_WEBSITE_ID } = await import("@/lib/constants");
    expect(UMAMI_URL).toBe("https://analytics.tvtvme.com");
    expect(UMAMI_WEBSITE_ID).toBe("eb985e75-d6fe-42d3-8e24-0de58c4bf22c");
  });
});
