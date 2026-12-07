export type RaceFirstOkOptions = {
  signal?: AbortSignal;
};

export type RaceOrderPreferredOptions = RaceFirstOkOptions & {
  onWaitingForEarlier?: (input: {
    candidateItem: string;
    pendingItems: string[];
  }) => void;
};

const mergeRaceSignals = (
  raceSignal: AbortSignal,
  parentSignal?: AbortSignal,
): AbortSignal => {
  if (!parentSignal) {
    return raceSignal;
  }

  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([raceSignal, parentSignal]);
  }

  const merged = new AbortController();
  const abort = () => {
    raceSignal.removeEventListener("abort", abort);
    parentSignal.removeEventListener("abort", abort);
    merged.abort();
  };
  if (raceSignal.aborted || parentSignal.aborted) {
    merged.abort();
    return merged.signal;
  }
  raceSignal.addEventListener("abort", abort, { once: true });
  parentSignal.addEventListener("abort", abort, { once: true });
  return merged.signal;
};

/** Start candidates in order, refill freed slots immediately, accept first success. */
export const firstOkInBatches = async <T, R>(
  items: readonly T[],
  probe: (item: T, signal: AbortSignal) => Promise<R | null>,
  batchSize: number,
  options: RaceFirstOkOptions = {},
): Promise<{ item: T; value: R } | null> => {
  if (items.length === 0 || options.signal?.aborted) return null;
  const size = Number.isFinite(batchSize)
    ? Math.max(1, Math.floor(batchSize))
    : items.length;
  const raceAbort = new AbortController();
  const probeSignal = mergeRaceSignals(raceAbort.signal, options.signal);

  return new Promise((resolve) => {
    let nextIndex = 0;
    let active = 0;
    let settled = false;
    const onAbort = () => finish(null);
    const finish = (result: { item: T; value: R } | null) => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener("abort", onAbort);
      raceAbort.abort();
      resolve(result);
    };
    const launch = () => {
      if (settled) return;
      if (probeSignal.aborted) {
        finish(null);
        return;
      }
      while (active < size && nextIndex < items.length) {
        const item = items[nextIndex++]!;
        active += 1;
        void Promise.resolve()
          .then(() => (probeSignal.aborted ? null : probe(item, probeSignal)))
          .then((value) => {
            if (value !== null && !probeSignal.aborted) {
              finish({ item, value });
            }
          })
          .catch(() => undefined)
          .finally(() => {
            active -= 1;
            if (settled) return;
            if (nextIndex === items.length && active === 0) finish(null);
            else launch();
          });
      }
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });
    launch();
  });
};

export const raceFirstOk = <T, R>(
  items: readonly T[],
  probe: (item: T, signal: AbortSignal) => Promise<R | null>,
  options: RaceFirstOkOptions = {},
): Promise<{ item: T; value: R } | null> =>
  firstOkInBatches(items, probe, items.length, options);

/** Default window to wait for a higher-quality sibling once a weak winner lands. */
export const QUALITY_UPGRADE_GRACE_MS = 2_500;

export type ScoredRaceOptions<R> = RaceFirstOkOptions & {
  /** Higher is better; used to rank collected successes. */
  score: (value: R) => number;
  /**
   * Resolve as soon as a collected success satisfies this (no upgrade wait).
   * When omitted, the race finalizes on the first success.
   */
  isGoodEnough?: (value: R) => boolean;
  /** Max wait for a better sibling after a non-good-enough success arrives. */
  upgradeGraceMs?: number;
  /**
   * When set, a success starts the upgrade wait only if this returns true.
   * A false result stays in the score ranking and plays once every candidate
   * has finished, or the lookup budget ends.
   */
  startsUpgradeGrace?: (value: R) => boolean;
  /** Expand a stalled race one slot at a time, up to twice the initial concurrency. */
  hedgeDelayMs?: number;
  /** Retain a usable response when the enclosing lookup budget expires. */
  keepBestOnAbort?: boolean;
  /**
   * Opt-in. The first value that passes `isGoodEnough` wins immediately as
   * that value, and upgrade grace is skipped. When every candidate has
   * finished, or the lookup aborts, return a qualifier only — otherwise null.
   * A success that fails `isGoodEnough` never wins. Default off.
   */
  settleOnQualifier?: boolean;
};

/**
 * Race candidates like {@link firstOkInBatches}, but when the first success is
 * not "good enough" (e.g. an explicitly low-resolution source) keep racing for
 * up to `upgradeGraceMs` and resolve with the highest-scored success instead of
 * settling for whatever responded first.
 *
 * `settleOnQualifier` skips that grace. The first good-enough value wins as
 * itself, and a later finish or abort returns a qualifier only.
 */
export const firstScoredOkInBatches = async <T, R>(
  items: readonly T[],
  probe: (item: T, signal: AbortSignal) => Promise<R | null>,
  batchSize: number,
  options: ScoredRaceOptions<R>,
): Promise<{ item: T; value: R } | null> => {
  if (items.length === 0 || options.signal?.aborted) return null;
  const size = Number.isFinite(batchSize)
    ? Math.max(1, Math.floor(batchSize))
    : items.length;
  const graceMs = options.settleOnQualifier
    ? 0
    : options.isGoodEnough
      ? Math.max(0, options.upgradeGraceMs ?? QUALITY_UPGRADE_GRACE_MS)
      : 0;
  const raceAbort = new AbortController();
  const probeSignal = mergeRaceSignals(raceAbort.signal, options.signal);

  return new Promise((resolve) => {
    let nextIndex = 0;
    let active = 0;
    let settled = false;
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    let hedgeTimer: ReturnType<typeof setTimeout> | null = null;
    let activeLimit = size;
    const hedgeDelayMs = options.hedgeDelayMs;
    const maxActive = Math.min(items.length, size * 2);
    const successes: Array<{ item: T; value: R }> = [];

    const bestSuccess = (): { item: T; value: R } | null => {
      if (successes.length === 0) {
        return null;
      }
      return successes.reduce((best, current) =>
        options.score(current.value) > options.score(best.value)
          ? current
          : best,
      );
    };

    const bestQualifier = (): { item: T; value: R } | null => {
      let best: { item: T; value: R } | null = null;
      for (const current of successes) {
        if (!options.isGoodEnough?.(current.value)) continue;
        if (!best || options.score(current.value) > options.score(best.value)) {
          best = current;
        }
      }
      return best;
    };

    const clearGrace = () => {
      if (graceTimer !== null) {
        clearTimeout(graceTimer);
        graceTimer = null;
      }
    };

    const onAbort = () =>
      finish(
        options.settleOnQualifier
          ? bestQualifier()
          : options.keepBestOnAbort
            ? bestSuccess()
            : null,
      );
    const finish = (result: { item: T; value: R } | null) => {
      if (settled) return;
      settled = true;
      clearGrace();
      if (hedgeTimer !== null) clearTimeout(hedgeTimer);
      options.signal?.removeEventListener("abort", onAbort);
      raceAbort.abort();
      resolve(result);
    };

    const startGrace = () => {
      if (graceMs <= 0 || graceTimer !== null) {
        return;
      }
      graceTimer = setTimeout(() => {
        finish(bestSuccess());
      }, graceMs);
    };

    const launch = () => {
      if (settled) return;
      if (probeSignal.aborted) {
        finish(
          options.settleOnQualifier
            ? bestQualifier()
            : options.keepBestOnAbort
              ? bestSuccess()
              : null,
        );
        return;
      }
      while (active < activeLimit && nextIndex < items.length) {
        const item = items[nextIndex++]!;
        active += 1;
        void Promise.resolve()
          .then(() => (probeSignal.aborted ? null : probe(item, probeSignal)))
          .then((value) => {
            if (settled || value === null) {
              return;
            }
            if (probeSignal.aborted) {
              if (options.settleOnQualifier && options.isGoodEnough?.(value)) {
                successes.push({ item, value });
                finish({ item, value });
              } else if (
                options.keepBestOnAbort &&
                !options.settleOnQualifier
              ) {
                successes.push({ item, value });
              }
              return;
            }
            successes.push({ item, value });
            if (options.settleOnQualifier) {
              if (options.isGoodEnough?.(value)) {
                finish({ item, value });
              }
              return;
            }
            if (!options.isGoodEnough) {
              finish({ item, value });
              return;
            }
            if (options.isGoodEnough(value)) {
              finish(bestSuccess());
              return;
            }
            if (
              options.startsUpgradeGrace &&
              !options.startsUpgradeGrace(value)
            ) {
              return;
            }
            startGrace();
          })
          .catch(() => undefined)
          .finally(() => {
            active -= 1;
            if (settled) return;
            if (nextIndex === items.length && active === 0) {
              finish(
                options.settleOnQualifier ? bestQualifier() : bestSuccess(),
              );
            } else {
              launch();
            }
          });
      }
      if (
        !settled &&
        hedgeTimer === null &&
        hedgeDelayMs !== undefined &&
        hedgeDelayMs > 0 &&
        activeLimit < maxActive &&
        nextIndex < items.length
      ) {
        hedgeTimer = setTimeout(() => {
          hedgeTimer = null;
          activeLimit += 1;
          launch();
        }, hedgeDelayMs);
      }
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });
    launch();
  });
};

const pickEarliestItem = <T, R>(
  items: readonly T[],
  successes: ReadonlyArray<{ item: T; value: R }>,
): { item: T; value: R } =>
  successes.reduce((best, current) =>
    items.indexOf(current.item) < items.indexOf(best.item) ? current : best,
  );

/**
 * Race a batch in parallel but prefer the earliest successful item in `items`
 * order once no higher-priority provider is still pending.
 */
export const raceOrderPreferredOk = async <T, R>(
  items: readonly T[],
  probe: (item: T, signal: AbortSignal) => Promise<R | null>,
  options: RaceOrderPreferredOptions = {},
): Promise<{ item: T; value: R } | null> => {
  if (items.length === 0) {
    return null;
  }

  if (options.signal?.aborted) {
    return null;
  }

  const raceAbort = new AbortController();
  const probeSignal = mergeRaceSignals(raceAbort.signal, options.signal);
  const pending = new Set(items);
  const successes: Array<{ item: T; value: R }> = [];

  return await new Promise((resolve) => {
    let settled = false;
    let waitingLogged = false;

    const finish = (result: { item: T; value: R } | null) => {
      if (settled) {
        return;
      }
      settled = true;
      if (!raceAbort.signal.aborted) {
        raceAbort.abort();
      }
      resolve(result);
    };

    const tryFinalize = () => {
      if (settled || successes.length === 0) {
        return;
      }

      const best = pickEarliestItem(items, successes);
      const earlierPending = items.filter(
        (item) =>
          pending.has(item) && items.indexOf(item) < items.indexOf(best.item),
      );

      if (earlierPending.length > 0) {
        if (!waitingLogged) {
          waitingLogged = true;
          options.onWaitingForEarlier?.({
            candidateItem: String(best.item),
            pendingItems: earlierPending.map(String),
          });
        }
        return;
      }

      finish(best);
    };

    const settleFailure = (item: T) => {
      pending.delete(item);
      if (pending.size === 0) {
        finish(
          successes.length > 0 ? pickEarliestItem(items, successes) : null,
        );
        return;
      }
      tryFinalize();
    };

    for (const item of items) {
      if (probeSignal.aborted) {
        settleFailure(item);
        continue;
      }

      void Promise.resolve()
        .then(() => probe(item, probeSignal))
        .then((value) => {
          if (settled) {
            return;
          }

          if (probeSignal.aborted) {
            settleFailure(item);
            return;
          }

          if (value !== null) {
            successes.push({ item, value });
            tryFinalize();
            return;
          }

          settleFailure(item);
        })
        .catch(() => {
          if (!settled) {
            settleFailure(item);
          }
        });
    }
  });
};

export const firstOrderedOkInBatches = async <T, R>(
  items: readonly T[],
  probe: (item: T, signal: AbortSignal) => Promise<R | null>,
  batchSize: number,
  options: RaceOrderPreferredOptions = {},
): Promise<{ item: T; value: R } | null> => {
  const size = Math.max(1, batchSize);
  for (let index = 0; index < items.length; index += size) {
    if (options.signal?.aborted) {
      return null;
    }

    const batch = items.slice(index, index + size);
    const winner = await raceOrderPreferredOk(batch, probe, options);
    if (winner) {
      return winner;
    }
  }
  return null;
};
