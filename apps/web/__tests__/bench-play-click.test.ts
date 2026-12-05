/**
 * Play-click bench for a single title through prod-like egress.
 *
 * GATED: only runs with BENCH_PLAY_CLICK=1 so `vitest run` in CI skips it.
 *
 * Benches what Play actually waits for:
 *   1. per-provider scrapeProvider() (provider stage + validation stage split)
 *   2. full race TTFP via the same scoring as lib/playback/provider-lookup.ts
 *      (a measured target height wins immediately; a weaker hit waits out the
 *      upgrade grace)
 *
 * Usage (gluetun running, from apps/web):
 *   BENCH_PLAY_CLICK=1 BENCH_ROUNDS=1 \
 *   SCRAPE_PROXY_URL=http://127.0.0.1:8888 SCRAPE_PREFER_DIRECT=0 SCRAPE_TIMING_LOG=1 \
 *   bunx vitest run __tests__/bench-play-click.test.ts
 *
 * Env: TMDB_ID (default 1236045), MEDIA_TYPE=movie|tv (default movie),
 *   SEASON / EPISODE (tv only), BENCH_ROUNDS (default 1), BENCH_CONCURRENCY
 *   (default SCRAPE_RACE_CONCURRENCY).
 */
// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { createScrapeStageTimer, scrapeNow } from "@/lib/scrape/stage-timing";
import { scrapeProvider } from "@/lib/scrape";
import { TMDB_SCRAPE_PROVIDER_ORDER } from "@/lib/providers/registry";
import {
  getScrapeAttemptTimeoutMs,
  SCRAPE_RACE_CONCURRENCY,
} from "@/lib/scrape/provider-race";
import { firstScoredOkInBatches } from "@/lib/scrape/race-first";
import {
  DEFAULT_PLAYBACK_PREFERENCES,
  payloadQualityIsCompetitive,
  scoreAnimeScrapePayload,
} from "@/lib/playback/playback-preferences";
import { scrapeFetch } from "@/lib/scrape/fetch";
import { decodeObfuscatedHlsBody } from "@/lib/scrape/hls-body";

vi.setConfig({ testTimeout: 600_000, hookTimeout: 120_000 });

const TMDB_ID = Number(process.env.TMDB_ID ?? 1236045);
const MEDIA_TYPE = process.env.MEDIA_TYPE === "tv" ? "tv" : "movie";
const ROUNDS = Math.max(1, Number(process.env.BENCH_ROUNDS ?? 1) || 1);
const CONCURRENCY =
  Math.max(
    1,
    Number(process.env.BENCH_CONCURRENCY ?? SCRAPE_RACE_CONCURRENCY),
  ) || SCRAPE_RACE_CONCURRENCY;

const BASE_INPUT = {
  mediaType: MEDIA_TYPE,
  tmdbId: TMDB_ID,
  ...(MEDIA_TYPE === "tv"
    ? {
        seasonNumber: Number(process.env.SEASON ?? 1) || 1,
        episodeNumber: Number(process.env.EPISODE ?? 1) || 1,
      }
    : {}),
} as const;

const LABEL =
  MEDIA_TYPE === "tv"
    ? `tv:${TMDB_ID} S${(BASE_INPUT as { seasonNumber?: number }).seasonNumber}E${(BASE_INPUT as { episodeNumber?: number }).episodeNumber}`
    : `movie:${TMDB_ID}`;

type Sample = {
  ok: boolean;
  ms: number;
  providerMs?: number;
  validationMs?: number;
  error?: string;
};

const percentile = (sorted: number[], p: number): number | null => {
  if (sorted.length === 0) return null;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return sorted[idx] ?? null;
};

const fmtMs = (n: number | null | undefined): string =>
  n === null || n === undefined || !Number.isFinite(n)
    ? "—"
    : `${Math.round(n)}ms`;

const withTimeout = (ms: number): { signal: AbortSignal; done: () => void } => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("timeout"), ms);
  return { signal: controller.signal, done: () => clearTimeout(timer) };
};

describe.skipIf(process.env.BENCH_PLAY_CLICK !== "1")(
  "bench-play-click",
  () => {
    it("per-provider latencies", async () => {
      console.log(`\n=== bench-play-click: ${LABEL} rounds=${ROUNDS} ===`);
      console.log(
        `SCRAPE_PROXY_URL=${process.env.SCRAPE_PROXY_URL ?? "(unset)"}`,
      );
      console.log(
        `SCRAPE_PREFER_DIRECT=${process.env.SCRAPE_PREFER_DIRECT ?? "(unset)"}`,
      );
      console.log(`order=${TMDB_SCRAPE_PROVIDER_ORDER.join(",")}`);

      const byProvider = new Map<string, Sample[]>();
      for (const id of TMDB_SCRAPE_PROVIDER_ORDER) byProvider.set(id, []);

      for (let round = 1; round <= ROUNDS; round += 1) {
        console.log(`\n-- round ${round}/${ROUNDS} --`);
        for (const providerId of TMDB_SCRAPE_PROVIDER_ORDER) {
          const budgetMs = getScrapeAttemptTimeoutMs(providerId, false);
          const timing = createScrapeStageTimer();
          const started = scrapeNow();
          const { signal, done } = withTimeout(budgetMs);
          let sample: Sample;
          try {
            const result = await scrapeProvider(providerId, {
              ...BASE_INPUT,
              signal,
              timing,
            });
            const ms = scrapeNow() - started;
            const stages = timing.durations();
            sample = result.ok
              ? {
                  ok: true,
                  ms,
                  providerMs: stages.provider,
                  validationMs: stages.validation,
                }
              : {
                  ok: false,
                  ms,
                  providerMs: stages.provider,
                  validationMs: stages.validation,
                  error: result.error,
                };
          } catch (error) {
            sample = {
              ok: false,
              ms: scrapeNow() - started,
              error: error instanceof Error ? error.message : "failed",
            };
          } finally {
            done();
          }
          byProvider.get(providerId)!.push(sample);
          const mark = sample.ok ? "✓" : "✗";
          const split =
            sample.providerMs !== undefined || sample.validationMs !== undefined
              ? ` (provider ${fmtMs(sample.providerMs)} / validation ${fmtMs(sample.validationMs)})`
              : "";
          console.log(
            `  ${mark} ${providerId.padEnd(14)} ${Math.round(sample.ms)}ms [budget ${budgetMs}ms]${split}${sample.error ? ` -> ${sample.error.slice(0, 100)}` : ""}`,
          );
        }
      }

      console.log("\nprovider          ok/n   rate   ok_p50  ok_p95  val_avg");
      const rows = [...byProvider.entries()].map(([id, samples]) => {
        const oks = samples
          .filter((s) => s.ok)
          .map((s) => s.ms)
          .sort((a, b) => a - b);
        const validations = samples
          .map((s) => s.validationMs ?? 0)
          .filter((n) => n > 0);
        const success = samples.filter((s) => s.ok).length;
        return {
          id,
          success,
          n: samples.length,
          rate: samples.length ? success / samples.length : 0,
          okP50: percentile(oks, 50),
          okP95: percentile(oks, 95),
          valAvg: validations.length
            ? validations.reduce((a, b) => a + b, 0) / validations.length
            : 0,
        };
      });
      for (const r of rows) {
        console.log(
          `${r.id.padEnd(16)} ${String(r.success).padStart(2)}/${String(r.n).padEnd(2)}  ${(r.rate * 100).toFixed(0).padStart(3)}%   ${fmtMs(r.okP50).padStart(6)}  ${fmtMs(r.okP95).padStart(6)}  ${fmtMs(r.valAvg).padStart(6)}`,
        );
      }
      console.log(
        "suggested order: " +
          [...rows]
            .sort((a, b) => {
              if (b.rate !== a.rate) return b.rate - a.rate;
              return (a.okP50 ?? Infinity) - (b.okP50 ?? Infinity);
            })
            .map((r) => r.id)
            .join(" → "),
      );
      expect(TMDB_ID).toBeGreaterThan(0);
    }, 600_000);

    it("full race TTFP", async () => {
      const ttfs: Array<{ ms: number; winner: string | null }> = [];
      for (let round = 1; round <= ROUNDS; round += 1) {
        const started = scrapeNow();
        const winner = await firstScoredOkInBatches(
          [...TMDB_SCRAPE_PROVIDER_ORDER],
          async (providerId, attemptSignal) => {
            if (attemptSignal.aborted) return null;
            const budgetMs = getScrapeAttemptTimeoutMs(providerId, false);
            const { signal: budgetSignal, done } = withTimeout(budgetMs);
            try {
              const combined =
                typeof AbortSignal.any === "function"
                  ? AbortSignal.any([attemptSignal, budgetSignal])
                  : attemptSignal;
              const result = await scrapeProvider(providerId, {
                ...BASE_INPUT,
                signal: combined,
              });
              if (attemptSignal.aborted) return null;
              if (result.ok && result.streamUrl) {
                return {
                  providerId,
                  payload: {
                    streamKind: /\.mp4(?:[?#]|$)/i.test(result.streamUrl)
                      ? "mp4"
                      : "hls",
                    qualities: result.qualities,
                    subtitles: result.subtitles,
                    audioVersions: result.audioVersions,
                    nativeAudioTrackCount: result.nativeAudioTrackCount,
                    nativeSubtitleTrackCount: result.nativeSubtitleTrackCount,
                    maxVideoHeight: result.maxVideoHeight,
                  },
                };
              }
              return null;
            } catch {
              return null;
            } finally {
              done();
            }
          },
          CONCURRENCY,
          {
            hedgeDelayMs: 1_000,
            score: (w) =>
              scoreAnimeScrapePayload(w.payload, DEFAULT_PLAYBACK_PREFERENCES),
            isGoodEnough: (w) =>
              payloadQualityIsCompetitive(
                w.payload,
                DEFAULT_PLAYBACK_PREFERENCES.playbackQuality,
              ),
          },
        ).catch(() => null);
        const ms = scrapeNow() - started;
        ttfs.push({ ms, winner: winner?.item ?? null });
        console.log(
          `  round ${round}/${ROUNDS}: ${winner ? `WIN ${winner.item}` : "MISS"} in ${Math.round(ms)}ms`,
        );
      }
      const sorted = ttfs.map((t) => t.ms).sort((a, b) => a - b);
      const wins = new Map<string, number>();
      for (const t of ttfs) {
        if (t.winner) wins.set(t.winner, (wins.get(t.winner) ?? 0) + 1);
      }
      console.log(
        `\nrace TTFP: p50 ${fmtMs(percentile(sorted, 50))} / p95 ${fmtMs(percentile(sorted, 95))} / max ${fmtMs(sorted[sorted.length - 1])}`,
      );
      console.log(
        `winners: ${[...wins.entries()].map(([k, v]) => `${k}×${v}`).join(", ") || "none"}`,
      );
      expect(true).toBe(true);
    }, 600_000);

    it("winner liveness (first-segment TTFB)", async () => {
      console.log(`\n--- phase 3: first-segment probe (${LABEL}) ---`);
      console.log(
        "Downloads the first real media segment per winner — the 1KB playlist",
      );
      console.log(
        "peek in probeScrapePlaybackPath passes while full segments stall.",
      );
      for (const providerId of TMDB_SCRAPE_PROVIDER_ORDER) {
        const budgetMs = getScrapeAttemptTimeoutMs(providerId, false);
        const resolveTimer = createScrapeStageTimer();
        const resolveStarted = scrapeNow();
        const { signal: resolveSignal, done: resolveDone } =
          withTimeout(budgetMs);
        let streamUrl: string | null = null;
        let referer: string | undefined;
        try {
          const result = await scrapeProvider(providerId, {
            ...BASE_INPUT,
            signal: resolveSignal,
            timing: resolveTimer,
          });
          if (result.ok) {
            streamUrl = result.streamUrl;
            referer = result.referer;
          } else {
            console.log(
              `  ✗ ${providerId.padEnd(14)} no source (${result.error.slice(0, 80)})`,
            );
          }
        } catch (error) {
          console.log(
            `  ✗ ${providerId.padEnd(14)} resolve threw (${(error instanceof Error ? error.message : "failed").slice(0, 80)})`,
          );
        } finally {
          resolveDone();
        }
        if (!streamUrl) continue;

        const probe = await probeFirstSegmentBytes(
          streamUrl,
          referer,
          `  ${providerId.padEnd(14)}`,
        );
        console.log(
          `  ${probe.ok ? "✓" : "✗"} ${providerId.padEnd(14)} resolve ${Math.round(scrapeNow() - resolveStarted)}ms | seg ttfb ${fmtMs(probe.ttfbMs)} total ${fmtMs(probe.totalMs)} bytes ${probe.bytes ?? "—"}${probe.detail ? ` -> ${probe.detail.slice(0, 80)}` : ""}`,
        );
      }
      expect(TMDB_ID).toBeGreaterThan(0);
    }, 600_000);
  },
);

/** Whole-segment budget: transcodes warm up, but not forever. */
const SEGMENT_PROBE_TIMEOUT_MS = 20_000;

type SegmentProbe = {
  ok: boolean;
  ttfbMs?: number;
  totalMs?: number;
  bytes?: number;
  detail?: string;
};

/**
 * Follow one hop of HLS (master -> variant -> first .ts) and download the
 * first media segment end to end. Returns ok:false when a winner that passed
 * the 1KB playlist peek cannot actually deliver bytes — the prod failure mode.
 */
const probeFirstSegmentBytes = async (
  streamUrl: string,
  referer: string | undefined,
  logPrefix: string,
): Promise<SegmentProbe> => {
  const started = scrapeNow();
  const { signal, done } = withTimeout(SEGMENT_PROBE_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = referer ? { Referer: referer } : {};
    const looksLikePlaylist =
      /\.m3u8(?:[?#]|$)/i.test(streamUrl) ||
      !/\.(mp4|mkv|webm|avi)(?:[?#]|$)/i.test(streamUrl);

    let mediaUrl = streamUrl;
    if (looksLikePlaylist) {
      const playlistRes = await scrapeFetch(streamUrl, {
        headers,
        signal,
        timeoutMs: SEGMENT_PROBE_TIMEOUT_MS,
        retryAttempts: 1,
      });
      if (!playlistRes.ok) {
        return { ok: false, detail: `playlist http ${playlistRes.status}` };
      }
      const body = decodeObfuscatedHlsBody(await playlistRes.text());
      if (!body.includes("#EXTM3U")) {
        return { ok: false, detail: "not an HLS playlist" };
      }
      const lines = body
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith("#"));
      const variant = lines.find((line) => /\.m3u8(?:[?#]|$)/i.test(line));
      if (variant) {
        const variantUrl = new URL(variant, streamUrl).toString();
        console.log(`${logPrefix} variant -> ${variantUrl.slice(0, 90)}`);
        const variantRes = await scrapeFetch(variantUrl, {
          headers,
          signal,
          timeoutMs: SEGMENT_PROBE_TIMEOUT_MS,
          retryAttempts: 1,
        });
        if (!variantRes.ok) {
          return { ok: false, detail: `variant http ${variantRes.status}` };
        }
        const variantBody = decodeObfuscatedHlsBody(await variantRes.text());
        const variantLines = variantBody
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line && !line.startsWith("#"));
        const first =
          variantLines.find((line) =>
            /\.(ts|m4s|mp4|aac|mp3)(?:[?#]|$)/i.test(line),
          ) ??
          variantLines[0] ??
          null;
        if (!first) {
          return { ok: false, detail: "variant has no segments" };
        }
        mediaUrl = new URL(first, variantUrl).toString();
      } else {
        const first =
          lines.find((line) =>
            /\.(ts|m4s|mp4|aac|mp3)(?:[?#]|$)/i.test(line),
          ) ??
          lines[0] ??
          null;
        if (!first) {
          return { ok: false, detail: "playlist has no segments" };
        }
        mediaUrl = new URL(first, streamUrl).toString();
      }
    }

    const segStarted = scrapeNow();
    const segRes = await scrapeFetch(mediaUrl, {
      headers,
      signal,
      timeoutMs: SEGMENT_PROBE_TIMEOUT_MS,
      retryAttempts: 1,
    });
    const ttfbMs = scrapeNow() - segStarted;
    if (!segRes.ok) {
      return { ok: false, ttfbMs, detail: `segment http ${segRes.status}` };
    }
    const bytes = (await segRes.arrayBuffer()).byteLength;
    const totalMs = scrapeNow() - started;
    if (bytes === 0) {
      return { ok: false, ttfbMs, totalMs, bytes, detail: "empty segment" };
    }
    return { ok: true, ttfbMs, totalMs, bytes };
  } catch (error) {
    return {
      ok: false,
      detail: error instanceof Error ? error.message : "failed",
    };
  } finally {
    done();
  }
};
