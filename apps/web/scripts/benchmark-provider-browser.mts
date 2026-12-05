/** bun scripts/benchmark-provider-browser.mts [report-label] [provider-name]
 * Uses existing localhost:3000 only. Measures explicit UI source selections.
 */
import { chromium, type Page } from "playwright";
import { writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import type { MoviHostElement } from "../lib/player/player-playback-ready";

type Event = {
  ms: number;
  kind: string;
  path?: string;
  status?: number;
  durationMs?: number;
  serverTiming?: string;
  error?: string;
};
type Row = {
  title: string;
  provider: string;
  outcome: string;
  sourceMs?: number;
  resolvedProvider?: string;
  frameMs?: number;
  events: Event[];
  detail?: string;
};
const label = process.argv[2] ?? "baseline",
  only = process.argv[3];
if (!/^[a-z0-9-]+$/.test(label)) throw Error("Invalid label");
const rows: Row[] = [];
const out = new URL(
  `./benchmark-results/providers-${label}.json`,
  import.meta.url,
);
const persist = () =>
  writeFileSync(
    out,
    JSON.stringify(
      {
        measuredAt: new Date().toISOString(),
        mode: label.startsWith("auto-")
          ? "real Play click, automatic lookup"
          : "isolated explicit provider selection",
        scope: label.startsWith("auto-")
          ? "Real Play click and automatic provider lookup through first decoded frame; fresh contexts; uncontrolled warm server/CDN caches; 45s observation cap"
          : "Initial automatic discovery stubbed before timing, then real isolated provider-menu selection through first decoded frame; fresh contexts; uncontrolled warm server/CDN caches; 45s cap; fallback successes excluded",
        rows,
      },
      null,
      2,
    ),
  );
const clean = (u: string) => {
  const parsed = new URL(u);
  if (parsed.origin !== "http://localhost:3000")
    return `${parsed.origin}/[redacted]`;
  const p = parsed.pathname;
  return p.startsWith("/api/scrape/play/")
    ? `/api/scrape/play/[token]/${p.split("/").at(-1)}`
    : p;
};
const automatic = label.startsWith("auto-");
async function setup(page: Page, tv: boolean, onPlay?: () => void) {
  let armed = false;
  await page.route("**/api/scrape", async (route) => {
    if (armed || automatic) {
      await route.continue();
      return;
    }
    const body = route.request().postDataJSON() as { providerId?: string };
    await route.fulfill({
      status: 200,
      json: {
        ok: false,
        providerId: body.providerId,
        error: "Benchmark setup: select an isolated source",
      },
    });
  });
  await page.goto(
    `http://localhost:3000/${tv ? "tvshows/42009" : "movies/10947"}`,
    { waitUntil: "domcontentloaded" },
  );
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll("button")].some((b) =>
        Object.keys(b).some((k) => k.startsWith("__reactProps")),
      ),
    undefined,
    { timeout: 30000 },
  );
  if (tv)
    await page.getByRole("button", { name: "Season 3", exact: true }).click();
  onPlay?.();
  await page
    .getByRole("button", { name: tv ? "Play Nosedive" : "Play", exact: true })
    .click();
  if (automatic) return () => undefined;
  await page.getByRole("button", { name: /^Source: Proxy failed/ }).waitFor();
  await page
    .getByRole("button", { name: /^Source:/ })
    .first()
    .click();
  return () => {
    armed = true;
  };
}
const browser = await chromium.launch({ headless: true });
try {
  const c = await browser.newContext(),
    p = await c.newPage();
  p.setDefaultTimeout(15000);
  try {
    if (!automatic) await setup(p, false);
  } catch (e) {
    writeFileSync(
      new URL("./benchmark-results/harness-diagnostic.txt", import.meta.url),
      (await p.locator("body").innerText()).slice(0, 4000),
    );
    throw e;
  }
  const entries = automatic
    ? ["Automatic"]
    : await p.getByRole("menuitem").allTextContents();
  const names = entries
    .map((s) => s.trim())
    .filter((s) =>
      /^(Automatic|Direct|Cineruv|VidSrc|VidRock|Bingr|MoviesAPI|VidLink|VidNest|KissKH|2Embed)$/.test(
        s,
      ),
    );
  if (!names.length)
    throw Error(`No provider entries: ${JSON.stringify(entries)}`);
  console.log(`Enabled: ${names.join(", ")}`);
  await c.close();
  for (const tv of [false, true])
    for (const provider of names.filter(
      (n) => !only || only.toLowerCase().split(",").includes(n.toLowerCase()),
    )) {
      const context = await browser.newContext(),
        page = await context.newPage();
      page.setDefaultTimeout(15000);
      const row: Row = {
        title: tv ? "tv-42009-s3e1" : "movie-10947",
        provider,
        outcome: "observation-timeout",
        events: [],
      };
      let started: number | undefined,
        done: () => void = () => undefined;
      const finished = new Promise<void>((resolve) => {
        done = resolve;
      });
      const elapsed = () =>
        Math.round(performance.now() - (started ?? performance.now()));
      const starts = new WeakMap<object, number>();
      await page.exposeFunction("reportBenchConfig", () => {
        if (started !== undefined)
          row.events.push({ ms: elapsed(), kind: "experiment:lowest-applied" });
      });
      await page.exposeFunction("reportBenchHls", (kind: string) => {
        if (started !== undefined) row.events.push({ ms: elapsed(), kind });
      });
      await page.addInitScript(
        ({ lowest }) => {
          type Instance = {
            config: {
              startLevel?: number;
              testBandwidth?: boolean;
              progressive?: boolean;
              loader?: { name?: string };
            };
            startLevel: number;
            on: (
              name: string,
              callback: (
                event: string,
                data: { frag?: { level?: number; bitrateTest?: boolean } },
              ) => void,
            ) => void;
          };
          const report = (kind: string) => {
            void (
              window as unknown as {
                reportBenchHls: (kind: string) => Promise<void>;
              }
            ).reportBenchHls(kind);
          };
          document.addEventListener(
            "hls-instance",
            (event) => {
              const hls = (event as CustomEvent<Instance>).detail;
              if (!hls?.config) return;
              report("engine:vidstack-hls");
              if (hls.config.progressive)
                report(
                  `experiment:progressive-active:${hls.config.loader?.name ?? "unknown-loader"}`,
                );
              if (lowest) {
                hls.config.startLevel = 0;
                hls.config.testBandwidth = false;
                hls.startLevel = 0;
                if (hls.config.startLevel === 0 && !hls.config.testBandwidth)
                  report("experiment:lowest-applied");
              }
              for (const name of [
                "hlsManifestParsed",
                "hlsFragLoaded",
                "hlsFragBuffered",
              ]) {
                hls.on(name, (_event, data) =>
                  report(
                    `${name}:level=${data.frag?.level ?? "manifest"}:bandwidthTest=${data.frag?.bitrateTest ?? false}`,
                  ),
                );
              }
            },
            true,
          );
        },
        { lowest: label.includes("lowest") },
      );
      if (label.includes("lowest"))
        await page.addInitScript(() => {
          const define = customElements.define.bind(customElements);
          customElements.define = (name, ctor, options) => {
            if (name === "movi-player") {
              let prototype = ctor.prototype;
              let descriptor: PropertyDescriptor | undefined;
              while (prototype && !descriptor) {
                descriptor = Object.getOwnPropertyDescriptor(
                  prototype,
                  "hlsConfig",
                );
                prototype = Object.getPrototypeOf(prototype);
              }
              if (descriptor?.set) {
                const original = descriptor;
                Object.defineProperty(ctor.prototype, "hlsConfig", {
                  ...original,
                  set(value: unknown) {
                    void (
                      window as unknown as {
                        reportBenchConfig: () => Promise<void>;
                      }
                    ).reportBenchConfig();
                    original.set?.call(this, {
                      ...(typeof value === "object" && value !== null
                        ? value
                        : {}),
                      startLevel: 0,
                      testBandwidth: false,
                    });
                  },
                });
              }
            }
            return define(name, ctor, options);
          };
        });
      await page.exposeFunction("reportBenchFrame", (sourceLabel?: string) => {
        if (
          started !== undefined &&
          row.sourceMs !== undefined &&
          row.frameMs === undefined
        ) {
          row.frameMs = elapsed();
          const chosen = /Source:\s*(.*?)\s*—/.exec(sourceLabel ?? "")?.[1];
          row.resolvedProvider = chosen;
          if (automatic && chosen) {
            const event = row.events
              .filter(
                (e) =>
                  e.kind === `source:${chosen.toLowerCase()}:ok` &&
                  e.ms <= row.frameMs!,
              )
              .at(-1);
            if (event) row.sourceMs = event.ms;
          }
          row.outcome = "played";
          done();
        }
      });
      await page.addInitScript(() => {
        const reportFrame = () => {
          void (
            window as unknown as {
              reportBenchFrame: (label?: string) => Promise<void>;
            }
          ).reportBenchFrame(
            document
              .querySelector('button[aria-label^="Source:"]')
              ?.getAttribute("aria-label") ?? undefined,
          );
        };
        // Movi can present frames to a canvas with an empty native video element.
        const poll = window.setInterval(() => {
          const host = document.querySelector<MoviHostElement>("movi-player");
          if ((host?.player?.getRenderHealth?.()?.framesPresented ?? 0) > 0) {
            window.clearInterval(poll);
            reportFrame();
          }
        }, 100);
        const seen = new WeakSet<HTMLVideoElement>();
        new MutationObserver(() =>
          document.querySelectorAll("video").forEach((v) => {
            if (seen.has(v)) return;
            seen.add(v);
            v.requestVideoFrameCallback(reportFrame);
          }),
        ).observe(document, { childList: true, subtree: true });
      });
      page.on("request", (r) => starts.set(r, performance.now()));
      page.on("requestfailed", (r) => {
        if (
          started !== undefined &&
          (starts.get(r) ?? 0) >= started &&
          ["fetch", "xhr", "media"].includes(r.resourceType())
        )
          row.events.push({
            ms: elapsed(),
            kind: "failed",
            path: clean(r.url()),
            error: r.failure()?.errorText,
          });
      });
      page.on("response", async (r) => {
        if (
          started === undefined ||
          !r.url().includes("/api/") ||
          (starts.get(r.request()) ?? 0) < started
        )
          return;
        const path = clean(r.url());
        row.events.push({
          ms: elapsed(),
          kind: "headers",
          path,
          status: r.status(),
          durationMs: Math.round(
            performance.now() - (starts.get(r.request()) ?? performance.now()),
          ),
          serverTiming: r.headers()["server-timing"],
        });
        if (path === "/api/scrape")
          try {
            const data = (await r.json()) as {
              ok?: boolean;
              providerId?: string;
              error?: string;
            };
            if (started === undefined) return;
            row.events.push({
              ms: elapsed(),
              kind: `source:${data.providerId}:${data.ok ? "ok" : "failed"}`,
              error: data.error,
            });
            if (
              data.ok &&
              (provider === "Automatic" ||
                data.providerId?.toLowerCase() === provider.toLowerCase())
            )
              row.sourceMs ??= elapsed();
            else if (data.ok) {
              row.outcome = "other-provider-won";
              done();
            } else if (
              data.providerId?.toLowerCase() === provider.toLowerCase()
            ) {
              row.detail = data.error;
              row.outcome = "source-failed";
              done();
            }
          } catch {
            /* Aborted candidates remain in the timeline. */
          }
        if (
          provider === "Direct" &&
          path.startsWith("/api/transcode/") &&
          row.sourceMs === undefined
        )
          row.sourceMs = elapsed();
        if (path.startsWith("/api/scrape/play/"))
          try {
            await r.finished();
            row.events.push({
              ms: elapsed(),
              kind: "asset-finished",
              path,
              status: r.status(),
            });
          } catch {
            /* Request failure captured separately. */
          }
      });
      try {
        const arm = await setup(
          page,
          tv,
          automatic
            ? () => {
                started = performance.now();
              }
            : undefined,
        );
        arm();
        if (!automatic) {
          started = performance.now();
          await page
            .getByRole("menuitem", {
              name: new RegExp(`^${provider}(?: Selected)?$`),
            })
            .click();
        }
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          finished,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, 45000);
          }),
        ]);
        if (timer) clearTimeout(timer);
        if (row.frameMs === undefined)
          row.detail ??= (await page.locator("body").innerText()).slice(0, 300);
      } catch (e) {
        row.outcome = "harness-error";
        row.detail = JSON.stringify(
          await page.getByRole("menuitem").allTextContents(),
        );
        row.detail = `${e instanceof Error ? e.message : String(e)}; menu=${row.detail}`;
      } finally {
        started = undefined;
        rows.push(row);
        persist();
        console.log(
          JSON.stringify({
            title: row.title,
            provider,
            outcome: row.outcome,
            sourceMs: row.sourceMs,
            frameMs: row.frameMs,
            detail: row.detail,
          }),
        );
        await context.close();
      }
    }
} finally {
  await browser.close();
}
