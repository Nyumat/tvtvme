import { describe, expect, it, vi } from "vitest";
import { createCaptionCache } from "@/lib/scrape/caption-cache";
const signal = () => new AbortController().signal;
const tick = async () => {
  await Promise.resolve();
  await Promise.resolve();
};
function setup() {
  let clock = 0;
  return {
    cache: createCaptionCache<string>({
      maxBytes: 8,
      maxEntries: 2,
      freshMs: 10,
      staleMs: 20,
      sizeOf: (x) => x.length,
      now: () => clock,
    }),
    advance: (ms: number) => {
      clock += ms;
    },
  };
}
describe("validated caption cache", () => {
  it("hits fresh resources, scopes keys, expires and serves stale only for allowed failures", async () => {
    const { cache, advance } = setup();
    const loader = vi.fn(async () => "valid");
    expect(await cache.get("a", loader, signal(), () => false)).toEqual({
      value: "valid",
      cache: "miss",
    });
    expect((await cache.get("a", loader, signal(), () => false)).cache).toBe(
      "hit",
    );
    await cache.get("b", loader, signal(), () => false);
    expect(loader).toHaveBeenCalledTimes(2);
    advance(11);
    const fail = async () => {
      throw new Error("network");
    };
    expect((await cache.get("b", fail, signal(), () => true)).cache).toBe(
      "stale",
    );
    await expect(cache.get("b", fail, signal(), () => false)).rejects.toThrow(
      "network",
    );
    advance(10);
    await expect(cache.get("b", fail, signal(), () => true)).rejects.toThrow(
      "network",
    );
  });
  it("evicts by byte/entry budget and declines oversize values", async () => {
    const { cache } = setup();
    const loader = vi.fn(async () => "1234");
    await cache.get("a", loader, signal(), () => false);
    await cache.get("b", loader, signal(), () => false);
    await cache.get("a", loader, signal(), () => false);
    await cache.get("c", loader, signal(), () => false);
    expect((await cache.get("b", loader, signal(), () => false)).cache).toBe(
      "miss",
    );
    const huge = vi.fn(async () => "123456789");
    await cache.get("huge", huge, signal(), () => false);
    await cache.get("huge", huge, signal(), () => false);
    expect(huge).toHaveBeenCalledTimes(2);
  });
  it("deduplicates concurrent work and one abort does not cancel another subscriber", async () => {
    const { cache } = setup();
    let finish: ((x: string) => void) | undefined;
    let owner: AbortSignal | undefined;
    const loader = vi.fn((s: AbortSignal) => {
      owner = s;
      return new Promise<string>((resolve) => {
        finish = resolve;
      });
    });
    const first = new AbortController();
    const second = new AbortController();
    const a = cache.get("a", loader, first.signal, () => false);
    const b = cache.get("a", loader, second.signal, () => false);
    await tick();
    first.abort();
    await expect(a).rejects.toMatchObject({ name: "AbortError" });
    expect(owner?.aborted).toBe(false);
    finish?.("valid");
    expect(await b).toEqual({ value: "valid", cache: "miss" });
    expect(loader).toHaveBeenCalledTimes(1);
  });
  it("last cancellation cancels work and later request can retry without caching late output", async () => {
    const { cache } = setup();
    let finish: ((x: string) => void) | undefined;
    let owner: AbortSignal | undefined;
    const abort = new AbortController();
    const pending = cache.get(
      "a",
      (s) => {
        owner = s;
        return new Promise<string>((resolve) => {
          finish = resolve;
        });
      },
      abort.signal,
      () => true,
    );
    await tick();
    abort.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(owner?.aborted).toBe(true);
    finish?.("late");
    await tick();
    expect(
      await cache.get(
        "a",
        async () => "new",
        signal(),
        () => false,
      ),
    ).toEqual({ value: "new", cache: "miss" });
  });
});
