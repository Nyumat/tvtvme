async (page) => {
  const tv = new URL(page.url()).pathname === "/tvshows/42009";
  if (tv)
    await page.getByRole("button", { name: "Season 3", exact: true }).click();
  await page.evaluate(() =>
    (() => {
      const b = (window.__playBench = {
        origin: performance.now(),
        click: null,
        events: [],
        resources: [],
      });
      const log = (type, detail = {}) =>
        b.events.push({
          type,
          ms: Math.round(performance.now() - (b.click ?? b.origin)),
          ...detail,
        });
      const clean = (u) => {
        try {
          const p = new URL(u, location.href);
          return p.pathname.startsWith("/api/scrape/play/")
            ? "/api/scrape/play/[token]/" + p.pathname.split("/").pop()
            : p.pathname;
        } catch {
          return "unknown";
        }
      };
      document.addEventListener(
        "click",
        (e) => {
          const x = e.target.closest("button");
          if (
            x &&
            /^(Play|Watch|Resume)/i.test(
              x.getAttribute("aria-label") || x.innerText,
            )
          ) {
            if (b.click === null) b.click = performance.now();
            log("click", { text: x.innerText });
          }
        },
        true,
      );
      const f = window.fetch;
      window.fetch = async function (...a) {
        const u = String(a[0]?.url ?? a[0]);
        const relevant = /api\/(scrape|movies|tv|cap|transcode)/.test(u);
        let provider;
        try {
          provider = JSON.parse(a[1]?.body ?? "{}").providerId;
        } catch {
          /* Preserve timing data when optional parsing or frame wait fails. */
        }
        if (relevant) log("fetch-start", { path: clean(u), provider });
        try {
          const r = await f.apply(this, a);
          if (relevant) {
            log("fetch-headers", {
              path: clean(u),
              provider,
              status: r.status,
            });
            if (clean(u) === "/api/scrape")
              r.clone()
                .json()
                .then((d) =>
                  log("scrape-body", {
                    provider,
                    ok: d.ok,
                    error: d.error,
                    playPath: d.playUrl ? clean(d.playUrl) : undefined,
                  }),
                )
                .catch(() => {
                  /* Optional response observation must not affect playback. */
                });
          }
          return r;
        } catch (e) {
          if (relevant)
            log("fetch-error", { path: clean(u), provider, error: e.name });
          throw e;
        }
      };
      new PerformanceObserver((l) => {
        for (const r of l.getEntries())
          if (/api\/|m3u8|\.ts\b|\.m4s\b/.test(r.name))
            b.resources.push({
              path: clean(r.name),
              startMs: Math.round(r.startTime - (b.click ?? b.origin)),
              durationMs: Math.round(r.duration),
              bytes: r.transferSize,
            });
      }).observe({ type: "resource", buffered: false });
      const xo = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function (method, url, ...rest) {
        const path = clean(url);
        this.addEventListener("loadend", () => {
          if (path.includes("/api/scrape/play/"))
            log("xhr-end", {
              path,
              status: this.status,
              bytes:
                this.response?.byteLength ??
                (typeof this.response === "string"
                  ? this.response.length
                  : undefined),
            });
        });
        if (path.includes("/api/scrape/play/")) log("xhr-start", { path });
        return xo.call(this, method, url, ...rest);
      };
      const seen = new WeakSet();
      const scan = () =>
        document.querySelectorAll("video").forEach((v) => {
          if (seen.has(v)) return;
          seen.add(v);
          log("video-mounted");
          for (const e of [
            "loadstart",
            "loadedmetadata",
            "loadeddata",
            "canplay",
            "playing",
            "waiting",
            "error",
          ])
            v.addEventListener(e, () =>
              log("video-" + e, {
                readyState: v.readyState,
                time: v.currentTime,
                error: v.error?.code,
              }),
            );
          if (v.requestVideoFrameCallback)
            v.requestVideoFrameCallback(() =>
              log("first-video-frame", { time: v.currentTime }),
            );
        });
      new MutationObserver(scan).observe(document.documentElement, {
        childList: true,
        subtree: true,
      });
      scan();
      return "timing installed";
    })(),
  );
  await page
    .getByRole("button", { name: tv ? "Play Nosedive" : "Play", exact: true })
    .click();
  try {
    await page.waitForFunction(
      () =>
        window.__playBench.events.some((e) => e.type === "first-video-frame"),
      undefined,
      { timeout: 45000 },
    );
  } catch {
    /* Preserve timing data when optional parsing or frame wait fails. */
  }
  console.log(
    JSON.stringify(
      await page.evaluate(() => ({
        timing: window.__playBench,
        video: [...document.querySelectorAll("video")].map((v) => ({
          ready: v.readyState,
          time: v.currentTime,
          error: v.error?.message,
        })),
        text: document.body.innerText.slice(0, 400),
      })),
    ),
  );
};
