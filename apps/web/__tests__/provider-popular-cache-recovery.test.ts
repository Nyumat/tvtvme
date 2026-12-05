import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const recoveredItems = [{ id: 550, title: "Fight Club" }];

describe("provider popular response recovery", () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllGlobals());

  it.each([{ error: "Unavailable" }, { items: null }, null])(
    "does not retain a malformed successful response: %j",
    async (payload) => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(Response.json(payload))
        .mockResolvedValueOnce(Response.json({ items: recoveredItems }));
      vi.stubGlobal("fetch", fetchMock);
      const { fetchProviderPopularItems } = await import(
        "@/lib/client/provider-popular-cache"
      );

      await expect(fetchProviderPopularItems("8", "movie")).rejects.toThrow(
        "missing items",
      );
      await expect(fetchProviderPopularItems("8", "movie")).resolves.toEqual(
        recoveredItems,
      );
      expect(fetchMock).toHaveBeenCalledTimes(2);
    },
  );

  it("retains an explicitly empty catalog as a valid result", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ items: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const { fetchProviderPopularItems } = await import(
      "@/lib/client/provider-popular-cache"
    );

    await expect(fetchProviderPopularItems("8", "movie")).resolves.toEqual([]);
    await expect(fetchProviderPopularItems("8", "movie")).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("allows recovery after an HTTP failure", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ items: recoveredItems }));
    vi.stubGlobal("fetch", fetchMock);
    const { fetchProviderPopularItems } = await import(
      "@/lib/client/provider-popular-cache"
    );

    await expect(fetchProviderPopularItems("8", "movie")).rejects.toThrow(
      "503",
    );
    await expect(fetchProviderPopularItems("8", "movie")).resolves.toEqual(
      recoveredItems,
    );
  });
});
