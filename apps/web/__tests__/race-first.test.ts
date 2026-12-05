import { describe, expect, it, vi } from "vitest";

import {
  firstOkInBatches,
  firstOrderedOkInBatches,
  firstScoredOkInBatches,
  raceFirstOk,
  raceOrderPreferredOk,
} from "@/lib/scrape/race-first";

describe("raceFirstOk", () => {
  it("returns the first successful probe without waiting for slower failures", async () => {
    const started = Date.now();
    const winner = await raceFirstOk(["slow-fail", "fast-ok"], async (id) => {
      if (id === "slow-fail") {
        await new Promise((resolve) => setTimeout(resolve, 80));
        return null;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
      return id;
    });
    expect(winner).toEqual({ item: "fast-ok", value: "fast-ok" });
    expect(Date.now() - started).toBeLessThan(70);
  });

  it("returns null when every probe fails", async () => {
    const winner = await raceFirstOk(["a", "b"], async () => null);
    expect(winner).toBeNull();
  });

  it("aborts sibling probes after a winner is found", async () => {
    let siblingAborted = false;
    const winner = await raceFirstOk(["fast", "slow"], async (id, signal) => {
      if (id === "fast") {
        return "ok";
      }

      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          siblingAborted = true;
          reject(new DOMException("aborted", "AbortError"));
        };
        signal.addEventListener("abort", onAbort, { once: true });
        window.setTimeout(() => {
          signal.removeEventListener("abort", onAbort);
          resolve();
        }, 200);
      }).catch(() => null);

      return null;
    });

    expect(winner).toEqual({ item: "fast", value: "ok" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(siblingAborted).toBe(true);
  });
});

describe("firstOkInBatches", () => {
  it("walks candidate batches until one plays", async () => {
    const probed: string[] = [];
    const winner = await firstOkInBatches(
      ["a", "b", "c", "d"],
      async (id) => {
        probed.push(id);
        return id === "c" ? id : null;
      },
      2,
    );
    expect(winner).toEqual({ item: "c", value: "c" });
    expect(probed.sort()).toEqual(["a", "b", "c", "d"]);
  });
});

describe("raceOrderPreferredOk", () => {
  it("prefers the earliest successful provider in order", async () => {
    const winner = await raceOrderPreferredOk(
      ["vidsrc", "bingr"],
      async (id) => {
        if (id === "bingr") {
          await new Promise((resolve) => setTimeout(resolve, 5));
          return id;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
        return id;
      },
    );

    expect(winner).toEqual({ item: "vidsrc", value: "vidsrc" });
  });

  it("waits for earlier providers before using a later success", async () => {
    const started = Date.now();
    const winner = await raceOrderPreferredOk(
      ["vidsrc", "bingr"],
      async (id) => {
        if (id === "bingr") {
          return id;
        }
        await new Promise((resolve) => setTimeout(resolve, 30));
        return null;
      },
    );

    expect(winner).toEqual({ item: "bingr", value: "bingr" });
    expect(Date.now() - started).toBeGreaterThanOrEqual(25);
  });

  it("walks ordered batches until one batch succeeds", async () => {
    const winner = await firstOrderedOkInBatches(
      ["a", "b", "c", "d"],
      async (id) => (id === "c" ? id : null),
      2,
    );

    expect(winner).toEqual({ item: "c", value: "c" });
  });
});

describe("firstScoredOkInBatches", () => {
  it("resolves immediately when a good-enough success lands", async () => {
    const started = Date.now();
    const winner = await firstScoredOkInBatches(
      ["low", "high"],
      async (id) => {
        if (id === "low") {
          await new Promise((resolve) => setTimeout(resolve, 5));
          return { quality: 1, competitive: false };
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
        return { quality: 10, competitive: true };
      },
      2,
      {
        score: (value) => value.quality,
        isGoodEnough: (value) => value.competitive,
        upgradeGraceMs: 50,
      },
    );

    expect(winner).toEqual({
      item: "high",
      value: { quality: 10, competitive: true },
    });
    expect(Date.now() - started).toBeGreaterThanOrEqual(15);
  });

  it("keeps racing for a better-scored sibling when the first is weak", async () => {
    const winner = await firstScoredOkInBatches(
      ["weak", "better"],
      async (id) => {
        if (id === "weak") {
          return { quality: 1, competitive: false };
        }
        await new Promise((resolve) => setTimeout(resolve, 15));
        return { quality: 5, competitive: false };
      },
      2,
      {
        score: (value) => value.quality,
        isGoodEnough: (value) => value.competitive,
        upgradeGraceMs: 60,
      },
    );

    expect(winner).toEqual({
      item: "better",
      value: { quality: 5, competitive: false },
    });
  });

  it("settles on the current best once the grace window expires", async () => {
    const started = Date.now();
    const winner = await firstScoredOkInBatches(
      ["weak", "slow"],
      async (id) => {
        if (id === "weak") {
          return { quality: 1, competitive: false };
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
        return { quality: 9, competitive: false };
      },
      2,
      {
        score: (value) => value.quality,
        isGoodEnough: (value) => value.competitive,
        upgradeGraceMs: 30,
      },
    );

    expect(winner).toEqual({
      item: "weak",
      value: { quality: 1, competitive: false },
    });
    expect(Date.now() - started).toBeLessThan(90);
  });

  it("returns null when every candidate fails", async () => {
    const winner = await firstScoredOkInBatches(
      ["a", "b"],
      async () => null,
      2,
      {
        score: () => 0,
        isGoodEnough: () => true,
      },
    );
    expect(winner).toBeNull();
  });

  it("finalizes on first success when no good-enough predicate is given", async () => {
    const winner = await firstScoredOkInBatches(
      ["first", "second"],
      async (id) => {
        if (id === "first") return { quality: 1, competitive: false };
        await new Promise((resolve) => setTimeout(resolve, 20));
        return { quality: 9, competitive: true };
      },
      2,
      { score: (value) => value.quality },
    );

    expect(winner).toEqual({
      item: "first",
      value: { quality: 1, competitive: false },
    });
  });

  it("returns the qualifying value itself when settleOnQualifier is set", async () => {
    const winner = await firstScoredOkInBatches(
      ["taller", "qualifier"],
      async (id) =>
        id === "taller"
          ? { quality: 100, competitive: false }
          : { quality: 10, competitive: true },
      2,
      {
        score: (value) => value.quality,
        isGoodEnough: (value) => value.competitive,
        settleOnQualifier: true,
        upgradeGraceMs: 5_000,
      },
    );

    expect(winner).toEqual({
      item: "qualifier",
      value: { quality: 10, competitive: true },
    });
  });

  it("does not wait out upgrade grace for a higher qualifier", async () => {
    vi.useFakeTimers();
    try {
      const pending = firstScoredOkInBatches(
        ["ready", "later"],
        async (id, signal) => {
          if (id === "ready") return { quality: 720, competitive: true };
          await delay(5_000, signal);
          return { quality: 1080, competitive: true };
        },
        2,
        {
          score: (value) => value.quality,
          isGoodEnough: (value) => value.competitive,
          settleOnQualifier: true,
          upgradeGraceMs: 5_000,
        },
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(await pending).toEqual({
        item: "ready",
        value: { quality: 720, competitive: true },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops a non-qualifier when the race ends or aborts", async () => {
    const finished = await firstScoredOkInBatches(
      ["low"],
      async () => ({ quality: 480, competitive: false }),
      1,
      {
        score: (value) => value.quality,
        isGoodEnough: (value) => value.competitive,
        settleOnQualifier: true,
        keepBestOnAbort: true,
      },
    );
    expect(finished).toBeNull();

    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const pending = firstScoredOkInBatches(
        ["low", "hang"],
        async (id, signal) => {
          if (id === "low") return { quality: 480, competitive: false };
          return new Promise<null>((resolve) => {
            signal.addEventListener("abort", () => resolve(null), {
              once: true,
            });
          });
        },
        2,
        {
          signal: controller.signal,
          score: (value) => value.quality,
          isGoodEnough: (value) => value.competitive,
          settleOnQualifier: true,
          keepBestOnAbort: true,
        },
      );
      await vi.advanceTimersByTimeAsync(0);
      controller.abort();
      expect(await pending).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

const delay = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("aborted", "AbortError"));
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });

describe("ranked pair schedule", () => {
  it("finishes a junk-first pair before a serial walk and keeps rank on a hit", async () => {
    vi.useFakeTimers();
    try {
      let missSettled = false;
      const miss = firstOrderedOkInBatches(
        ["junk", "good", "later"],
        async (id, signal) => {
          if (id === "junk") {
            await delay(80, signal);
            return null;
          }
          if (id === "good") {
            await delay(30, signal);
            return id;
          }
          await delay(200, signal);
          return id;
        },
        2,
      ).then((value) => {
        missSettled = true;
        return value;
      });

      await vi.advanceTimersByTimeAsync(79);
      expect(missSettled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await miss).toEqual({ item: "good", value: "good" });

      let serialSettled = false;
      const serial = (async () => {
        await delay(80);
        await delay(30);
        return "good";
      })().then((value) => {
        serialSettled = true;
        return value;
      });
      await vi.advanceTimersByTimeAsync(109);
      expect(serialSettled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await serial).toBe("good");

      let hitSettled = false;
      const hit = firstOrderedOkInBatches(
        ["first", "second"],
        async (id, signal) => {
          await delay(id === "first" ? 40 : 5, signal);
          return id;
        },
        2,
      ).then((value) => {
        hitSettled = true;
        return value;
      });
      await vi.advanceTimersByTimeAsync(39);
      expect(hitSettled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await hit).toEqual({ item: "first", value: "first" });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("bounded lookup hedging", () => {
  it("starts a later winner without waiting for the original slow providers", async () => {
    vi.useFakeTimers();
    try {
      const started: string[] = [];
      const aborted: string[] = [];
      const pending = firstScoredOkInBatches(
        ["slow-a", "slow-b", "slow-c", "fast"],
        async (id, signal) => {
          started.push(id);
          if (id === "fast") return { quality: 1080 };
          return new Promise<null>((resolve) =>
            signal.addEventListener(
              "abort",
              () => {
                aborted.push(id);
                resolve(null);
              },
              { once: true },
            ),
          );
        },
        3,
        {
          score: (value) => value.quality,
          isGoodEnough: () => true,
          hedgeDelayMs: 1_000,
        },
      );
      await vi.advanceTimersByTimeAsync(999);
      expect(started).toEqual(["slow-a", "slow-b", "slow-c"]);
      await vi.advanceTimersByTimeAsync(1);
      expect(await pending).toEqual({ item: "fast", value: { quality: 1080 } });
      expect(aborted).toEqual(["slow-a", "slow-b", "slow-c"]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
  it("never exceeds twice the initial concurrency and cancels pending hedge timers", async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const started: number[] = [];
      const pending = firstScoredOkInBatches(
        [0, 1, 2, 3, 4, 5, 6, 7],
        async (id, signal) => {
          started.push(id);
          return new Promise<null>((resolve) =>
            signal.addEventListener("abort", () => resolve(null), {
              once: true,
            }),
          );
        },
        3,
        { signal: controller.signal, score: () => 1, hedgeDelayMs: 1_000 },
      );
      await vi.advanceTimersByTimeAsync(10_000);
      expect(started).toHaveLength(6);
      controller.abort();
      expect(await pending).toBeNull();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(started).toHaveLength(6);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
