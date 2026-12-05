import "server-only";
import { createHash } from "node:crypto";
import { anyAbortSignal } from "./abort";
import { createCaptionCache } from "./caption-cache";
import { CaptionFetchError, fetchCaptionResponse } from "./caption-fetch";
import {
  CAPTION_PROCESSOR_VERSION,
  CaptionReadError,
  processCaptionText,
  readCaptionResponseText,
} from "./caption-processing";
import type { ScrapePlaybackToken } from "./playback";

type ProcessedCaption = Extract<
  ReturnType<typeof processCaptionText>,
  { ok: true }
>;
export class CaptionResourceError extends Error {
  constructor(
    public readonly code: string,
    public readonly status = 502,
  ) {
    super(code);
    this.name = "CaptionResourceError";
  }
}
const captionCache = createCaptionCache<ProcessedCaption>({
  maxBytes: 32 * 1024 * 1024,
  maxEntries: 128,
  freshMs: 60 * 60_000,
  staleMs: 24 * 60 * 60_000,
  sizeOf: (value) => Buffer.byteLength(value.text),
});

export async function loadCaptionResource(
  playback: ScrapePlaybackToken,
  signal: AbortSignal,
) {
  const transport =
    playback.assetKind === "caption-segment" ? "segment" : "sidecar";
  // Scope by the exact authenticated request context. Never collapse tokens or cookie scopes.
  const key = createHash("sha256")
    .update(
      JSON.stringify([
        CAPTION_PROCESSOR_VERSION,
        playback.url,
        playback.referer,
        playback.cookies,
        playback.subtitleFormat,
        transport,
      ]),
    )
    .digest("hex");
  const load = async (ownerSignal: AbortSignal): Promise<ProcessedCaption> => {
    const deadline = anyAbortSignal(ownerSignal, AbortSignal.timeout(10_000));
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let upstream:
        | Awaited<ReturnType<typeof fetchCaptionResponse>>
        | undefined;
      try {
        upstream = await fetchCaptionResponse(playback.url, {
          referer: playback.referer,
          cookies: playback.cookies,
          signal: deadline,
        });
        const response = upstream.response;
        if (!response.ok || response.status === 206) {
          await response.body?.cancel();
          const retryable = response.status === 429 || response.status >= 500;
          if (retryable && attempt === 0) {
            const retryAfter = response.headers.get("retry-after");
            const seconds = retryAfter ? Number(retryAfter) : 0;
            // Do not retry sooner than a provider requested, nor exceed our budget.
            if (retryAfter && (!Number.isFinite(seconds) || seconds > 1))
              throw new CaptionFetchError("http-transient", response.status);
            if (seconds > 0)
              await new Promise<void>((resolve, reject) => {
                const onAbort = () => {
                  clearTimeout(timer);
                  reject(deadline.reason);
                };
                const timer = setTimeout(() => {
                  deadline.removeEventListener("abort", onAbort);
                  resolve();
                }, seconds * 1000);
                deadline.addEventListener("abort", onAbort, { once: true });
                if (deadline.aborted) onAbort();
              });
            continue;
          }
          throw new CaptionFetchError(
            retryable ? "http-transient" : "http-permanent",
            response.status,
          );
        }
        const text = await readCaptionResponseText(
          response,
          deadline,
          transport === "segment" ? 1024 * 1024 : undefined,
        );
        const result = processCaptionText(text, {
          format: playback.subtitleFormat,
          transport,
        });
        if (!result.ok)
          throw new CaptionResourceError(
            result.error,
            result.error === "no-usable-cues" ? 422 : 502,
          );
        return result;
      } catch (error) {
        deadline.throwIfAborted();
        if (
          attempt === 0 &&
          error instanceof CaptionFetchError &&
          error.code === "network"
        )
          continue;
        if (
          attempt === 0 &&
          !(error instanceof CaptionResourceError) &&
          !(error instanceof CaptionFetchError) &&
          !(error instanceof CaptionReadError)
        )
          continue;
        throw error;
      } finally {
        await upstream?.dispose();
      }
    }
    throw new CaptionResourceError("network");
  };
  // HLS segments are timeline resources; do not serve stale segments across discontinuities.
  if (transport === "segment")
    return { value: await load(signal), cache: "miss" as const };
  return captionCache.get(key, load, signal, (error) =>
    error instanceof CaptionFetchError
      ? ["network", "http-transient"].includes(error.code)
      : error instanceof Error && error.name === "TimeoutError",
  );
}
