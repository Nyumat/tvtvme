/** bun scripts/summarize-provider-benchmarks.mts */
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
const directory = new URL("./benchmark-results/", import.meta.url);
type Event = { kind: string; ms: number; error?: string };
type Row = {
  title: string;
  provider: string;
  resolvedProvider?: string;
  outcome: string;
  sourceMs?: number;
  frameMs?: number;
  events: Event[];
  detail?: string;
};
type Report = { measuredAt: string; rows: Row[] };
const files = readdirSync(directory)
  .filter((n) => /^providers-.*\.json$/.test(n))
  .sort();
const reports = new Map(
  files.map((file) => [
    file.replace("providers-", "").replace(".json", ""),
    JSON.parse(readFileSync(new URL(file, directory), "utf8")) as Report,
  ]),
);
const seconds = (ms: number | undefined) =>
  ms === undefined ? "—" : `${(ms / 1000).toFixed(2)}s`;
const median = (xs: number[]) => {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted.length
    ? ((sorted[Math.floor((sorted.length - 1) / 2)] ?? 0) +
        (sorted[Math.ceil((sorted.length - 1) / 2)] ?? 0)) /
        2
    : undefined;
};
const range = (xs: number[]) =>
  xs.length ? `${seconds(Math.min(...xs))}–${seconds(Math.max(...xs))}` : "—";
const names = [
  "Bingr",
  "VidSrc",
  "2Embed",
  "VidRock",
  "VidLink",
  "VidNest",
  "KissKH",
  "Cineruv",
  "MoviesAPI",
];
const cases = ["movie-10947", "tv-42009-s3e1"];
const baseline = reports.get("baseline")?.rows ?? [];
const control = reports.get("control-1")?.rows ?? [];
const lines = [
  "# Provider startup comparison",
  "",
  "The under-three-second target is not consistently achieved. All nine enabled TMDB proxy providers were attempted on movie 10947 and Black Mirror S3E1 (42009). Unavailable providers are failures, not zero-second results. No production deployment or build was performed.",
  "",
  "Retained: start later TMDB providers after 250 ms rather than one second, with the same provider order and bounded expansion; pass cancellation through VidRock API/MP4/probe work and stop losing candidates. Full source validation remains. Lowest-rendition, progressive-loading and 50 ms scheduling trials were not retained.",
  "",
  "## Individual-provider comparison",
  "",
  "Unchanged-player observations from the baseline and its control repeat. Each cell is the observed range of successful first-frame times (two samples where both succeeded), not a p95 estimate. Timing starts at the explicit source-menu selection; the initial automatic race was stubbed before timing so it could not win during selection. Timed requests and playback were real. An initial MoviesAPI locator error was rechecked successfully in control-1; only that real failure is summarized here.",
  "",
  "| Provider | Movie 10947 | TV 42009 S3E1 | Finding |",
  "| --- | ---: | ---: | --- |",
];
for (const name of names) {
  const rows = [...baseline, ...control].filter((r) => r.provider === name);
  const cells = cases.map((title) => {
    const samples = rows
      .filter(
        (r) =>
          r.title === title &&
          r.outcome === "played" &&
          r.frameMs !== undefined,
      )
      .map((r) => r.frameMs!);
    if (samples.length) return range(samples);
    const candidates = rows.filter(
      (r) => r.title === title && r.outcome !== "harness-error",
    );
    return candidates.some((r) => r.sourceMs !== undefined)
      ? "Resolved; no target frame"
      : "Unavailable / failed";
  });
  const finding =
    name === "Bingr"
      ? "No playable sources returned"
      : name === "VidSrc"
        ? "Upstream request failed / attempt did not complete"
        : name === "2Embed"
          ? "XPass playlist path missing"
          : name === "VidLink"
            ? "API resolves, but target does not reach a frame"
            : name === "KissKH"
              ? "No matching title"
              : name === "MoviesAPI"
                ? "Movie not encoded; no episode Vidora link"
                : "Played both titles; substantial run-to-run variability";
  lines.push(`| ${name} | ${cells[0]} | ${cells[1]} | ${finding} |`);
}
lines.push(
  "",
  "Direct was disabled in the observed menu; Hexa is omitted from the normal TMDB registry. They were not enabled for this test. Iframe-only and anime-specific providers are outside these two TMDB proxy cases.",
  "",
  "## Actual Play-click experiments",
  "",
  "These rows include automatic provider scheduling and end at requestVideoFrameCallback. Measurements start immediately before the automation dispatches Play, so actionability overhead is included. Fresh browser contexts; uncontrolled server/CDN caches, network and candidate selection. Source time is the API response for the provider shown in the source control when the frame appears. Small sequential samples cannot establish a causal speedup or production percentiles.",
  "",
  "| Configuration | Title | Runs | Median first frame | Range | Under 3s |",
  "| --- | --- | ---: | ---: | ---: | ---: |",
);
const groups: [string, string[]][] = [
  ["Original 1s scheduling", ["auto-control-2"]],
  ["250ms scheduling", ["auto-eager-1", "auto-eager-2", "auto-eager-3"]],
  [
    "250ms + cancellation (retained)",
    ["auto-final-1", "auto-final-2", "auto-final-3"],
  ],
  [
    "Progressive loading (rejected)",
    ["auto-progressive-1", "auto-progressive-2"],
  ],
  ["50ms + cancellation (rejected)", ["auto-hedge50-1", "auto-hedge50-2"]],
];
for (const [label, keys] of groups)
  for (const title of cases) {
    const rows = keys
      .flatMap((k) => reports.get(k)?.rows ?? [])
      .filter(
        (r) =>
          r.title === title &&
          r.outcome === "played" &&
          r.frameMs !== undefined,
      );
    const values = rows.map((r) => r.frameMs!);
    lines.push(
      `| ${label} | ${title === "movie-10947" ? "Movie" : "TV S3E1"} | ${rows.length} | ${seconds(median(values))} | ${range(values)} | ${values.filter((v) => v < 3000).length}/${values.length} |`,
    );
  }
lines.push(
  "",
  "The retained configuration reached the target in 4/6 observed runs. Its slower movie run selected VidNest (5.19s); the slower episode run also selected VidNest (3.59s). The four VidRock wins ranged from 2.10s to 2.38s. This does not guarantee future VidRock wins or universal under-3s starts.",
  "",
  "## Experiment decisions",
  "",
  "- Lower HLS start rendition / disable bandwidth testing: verified engine hooks worked, but control repeats were similarly fast and Cineruv regressed. Not retained. The first attempted hook targeted Movi while the site used Vidstack; that unapplied trial is excluded.",
  "- Progressive HLS loading: actual FetchLoader activation was verified. Both measured first frames still followed complete fragment delivery, with no clear repeatable advantage. Reverted.",
  "- 50ms hedge: same maximum concurrency, but movie results were 4.79s and 5.37s. No measured advantage over the 250ms configuration; reverted.",
  "- Earlier 250ms hedge: removes 750ms of deliberate waiting before the fourth provider when the first three stall. Tests cover launch timing and cancellation. It does not shorten upstream server work.",
  "- VidRock cancellation: request signals now reach API lookup, MP4 resolution and candidate probes; losing candidates are aborted after a win. Tests verify cancellation propagation. Individual end-to-end gains cannot be separated from cache/upstream variability in this sample.",
  "",
  "## Reproduce",
  "",
  "From apps/web, with the existing server on port 3000:",
  "",
  "```sh",
  "bun scripts/benchmark-provider-browser.mts my-control",
  "bun scripts/benchmark-provider-browser.mts lowest-my-trial vidrock,vidnest,cineruv",
  "bun scripts/benchmark-provider-browser.mts auto-my-repeat",
  "bun scripts/summarize-provider-benchmarks.mts",
  "```",
  "",
  "Labels beginning auto- measure ordinary Play; other labels measure isolated menu selection. Labels containing lowest install browser-only HLS overrides and record experiment:lowest-applied. Progressive trials require the corresponding temporary app config; their label alone does not enable that experiment. Each run saves a timestamped JSON report after every case and closes its browser. No dev server is started. A 45s observation cap is a benchmark bound, not proof the stream would never play. Reports redact signed playback paths. Script labels must be simple filename-safe words.",
  "",
  "Full individual sample timelines follow. Known exploratory or failed-harness samples are excluded from aggregate comparisons; no missing frame is counted as success.",
  "",
);
for (const [name, report] of reports) {
  if (name === "auto-control-1") continue;
  lines.push(
    `### ${name}`,
    "",
    `Recorded ${report.measuredAt}.`,
    "",
    "| Provider / winner | Title | Source | First frame | Outcome |",
    "| --- | --- | ---: | ---: | --- |",
  );
  for (const r of report.rows)
    lines.push(
      `| ${r.provider}${r.resolvedProvider ? ` / ${r.resolvedProvider}` : ""} | ${r.title} | ${seconds(r.sourceMs)} | ${seconds(r.frameMs)} | ${r.outcome} |`,
    );
  lines.push("");
}
writeFileSync(new URL("provider-comparison.md", directory), lines.join("\n"));
console.log(new URL("provider-comparison.md", directory).pathname);
