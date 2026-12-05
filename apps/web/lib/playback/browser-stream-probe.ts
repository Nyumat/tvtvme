import { anyAbortSignal } from "@/lib/scrape/abort";

/** Confirmed playable, confirmed unplayable, or "the check itself did not finish". */
export type BrowserStreamProbeResult = "playable" | "rejected" | "inconclusive";

const PROBE_TIMEOUT_MS = 2_000;
const PROGRESSIVE_MEDIA = /\.(mp4|m4v|webm|mkv|ogv)(?:[?#]|$)/i;
const MEDIA_CONTENT_TYPE = /video|audio|mpegurl|m3u8|octet-stream|dash\+xml/i;

/**
 * Progressive files play through a media element, which does not need CORS.
 * A `fetch` probe rejects those CDNs even when `<video>` can play them.
 */
export function isProgressiveMediaUrl(url: string): boolean {
  try {
    return PROGRESSIVE_MEDIA.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

/**
 * Check that the browser can start this URL the same way the player will.
 * HLS and DASH need a CORS `fetch`. Progressive files are checked with a
 * media element. A hung check is inconclusive, not a confirmed failure.
 */
export async function probeBrowserStream(
  url: string,
  signal: AbortSignal,
): Promise<BrowserStreamProbeResult> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "rejected";
  }
  if (signal.aborted) return "inconclusive";
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    return "rejected";
  }

  if (isProgressiveMediaUrl(url)) {
    return probeProgressiveMedia(url, signal);
  }
  return probeWithCorsFetch(url, signal);
}

async function probeWithCorsFetch(
  url: string,
  signal: AbortSignal,
): Promise<BrowserStreamProbeResult> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), PROBE_TIMEOUT_MS);
  let response: Response | undefined;
  try {
    response = await fetch(url, {
      mode: "cors",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      headers: { Range: "bytes=0-1" },
      signal: anyAbortSignal(signal, timeout.signal),
    });
    if (signal.aborted) return "inconclusive";
    if (
      response.ok &&
      MEDIA_CONTENT_TYPE.test(response.headers.get("content-type") ?? "")
    ) {
      return "playable";
    }
    return "rejected";
  } catch {
    return signal.aborted ? "inconclusive" : "rejected";
  } finally {
    clearTimeout(timer);
    await response?.body?.cancel().catch(() => undefined);
  }
}

function probeProgressiveMedia(
  url: string,
  signal: AbortSignal,
): Promise<BrowserStreamProbeResult> {
  if (typeof document === "undefined") {
    return Promise.resolve("inconclusive");
  }

  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    video.setAttribute("referrerpolicy", "no-referrer");

    let settled = false;
    const finish = (result: BrowserStreamProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      video.removeAttribute("src");
      try {
        video.load();
      } catch {
        // jsdom and torn-down elements can throw here.
      }
      resolve(result);
    };
    const onAbort = () => finish("inconclusive");
    const timer = setTimeout(() => finish("inconclusive"), PROBE_TIMEOUT_MS);

    video.addEventListener("loadedmetadata", () => finish("playable"), {
      once: true,
    });
    video.addEventListener("error", () => finish("rejected"), { once: true });

    if (signal.aborted) {
      finish("inconclusive");
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    video.src = url;
  });
}
