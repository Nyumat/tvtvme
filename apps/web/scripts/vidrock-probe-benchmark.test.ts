// @vitest-environment node
import { writeFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { readBoundedText } from "../lib/http/read-bounded-body";
import { fetchScrapePlaybackUpstream } from "../lib/scrape/playback-fetch";
import { decodeObfuscatedHlsBody } from "../lib/scrape/hls-body";
import {
  isHevcOnlyHlsPlaylist,
  isPoisonedHlsPlaylistBody,
} from "../lib/scrape/hls-poison";
import { extractHlsProbeTargets } from "../lib/scrape/validate-stream";
import { scrapeVidrock } from "../lib/scrape/providers/vidrock";

type Candidate = { playlistMs: number; fullMs?: number; fullOk?: boolean };
type ProbeRow = {
  title: string;
  round: number;
  ok: boolean;
  fullMs: number;
  playlistOnlyMs: number | null;
  estimatedHandoffSavingMs: number | null;
  playlistOnlyCandidateFullOk: boolean | null;
  error: string | undefined;
  candidates: Candidate[];
};
const state = vi.hoisted(() => ({ started: 0, candidates: [] as Candidate[] }));

// Benchmark-only interception; no production behavior changes.
vi.mock("../lib/scrape/playback-probe", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../lib/scrape/playback-probe")>();
  return {
    ...actual,
    probeScrapePlaybackPath: async (
      payload: Parameters<typeof actual.probeScrapePlaybackPath>[0],
      kind: Parameters<typeof actual.probeScrapePlaybackPath>[1],
    ) => {
      const { started, candidates } = state;
      if (kind !== "hls") return actual.probeScrapePlaybackPath(payload, kind);
      try {
        const response = await fetchScrapePlaybackUpstream(
          payload.url,
          payload.referer,
          {
            ...actual.withScrapePlayProbeOptions(),
            cookies: payload.cookies,
          },
        );
        if (!response.ok) {
          await response.body?.cancel();
          return false;
        }
        const body = decodeObfuscatedHlsBody(
          await readBoundedText(response, 64_000),
        );
        const targets = extractHlsProbeTargets(body, payload.url);
        const valid =
          body.includes("#EXTM3U") &&
          !isPoisonedHlsPlaylistBody(body) &&
          !isHevcOnlyHlsPlaylist(body) &&
          Boolean(targets.childPlaylist || targets.requiredAssets.length);
        const candidate: Candidate | undefined = valid
          ? { playlistMs: Math.round(performance.now() - started) }
          : undefined;
        if (candidate) candidates.push(candidate);
        // Same opening GET for both checkpoints; full probe reuses its body.
        const ok = await actual.probeScrapePlaybackPath(payload, kind, {
          playlistBody: body,
        });
        if (candidate) {
          candidate.fullMs = Math.round(performance.now() - started);
          candidate.fullOk = ok;
        }
        return ok;
      } catch {
        return false;
      }
    },
  };
});

const cases = [
  {
    label: "movie-10947",
    input: { mediaType: "movie" as const, tmdbId: 10947 },
  },
  {
    label: "tv-42009-s3e1",
    input: {
      mediaType: "tv" as const,
      tmdbId: 42009,
      seasonNumber: 3,
      episodeNumber: 1,
    },
  },
];
it.skipIf(process.env.VIDROCK_BENCH !== "1")(
  "compares live playlist/full validation",
  async () => {
    const rows: ProbeRow[] = [];
    for (let round = 1; round <= 3; round++) {
      for (const item of round % 2 ? cases : [...cases].reverse()) {
        state.candidates = [];
        state.started = performance.now();
        const result = await scrapeVidrock(item.input);
        const fullMs = Math.round(performance.now() - state.started);
        const candidates = state.candidates.map((candidate) => ({
          ...candidate,
        }));
        const first = [...candidates].sort(
          (a, b) => a.playlistMs - b.playlistMs,
        )[0];
        const row = {
          title: item.label,
          round,
          ok: result.ok,
          fullMs,
          playlistOnlyMs: first?.playlistMs ?? null,
          estimatedHandoffSavingMs:
            result.ok && first ? fullMs - first.playlistMs : null,
          playlistOnlyCandidateFullOk: first?.fullOk ?? null,
          error: result.ok ? undefined : result.error,
          candidates,
        };
        rows.push(row);
        console.log(JSON.stringify(row));
      }
    }
    writeFileSync(
      "/tmp/tvtvme-vidrock-probe-benchmark.json",
      JSON.stringify(
        {
          measuredAt: new Date().toISOString(),
          scope:
            "Paired upstream checkpoints, not first-frame timing. Local egress; no client cap; opening playlist reused. Cache state uncontrolled. Unfinished sibling probes may overlap samples.",
          rows,
        },
        null,
        2,
      ),
    );
    expect(rows).toHaveLength(6);
  },
  600_000,
);
