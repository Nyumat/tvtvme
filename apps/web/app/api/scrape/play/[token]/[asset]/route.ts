import { NextResponse } from "next/server";

import {
  CACHE_CONTROL_PLAY_HLS_MANIFEST,
  CACHE_CONTROL_PLAY_MEDIA,
  cacheControlForProxiedPlayAsset,
  convertAssToVtt,
  convertSrtToVtt,
  contentTypeForProxiedAsset,
  decodeScrapePlaybackToken,
  isAmbiguousPlaylistContentType,
  isDashManifestResponse,
  isDisguisedHlsSegment,
  isPlaylistResponse,
  isProxiedPlaySrtCaption,
  isProxiedPlayCaption,
  playUpstreamAbortSignal,
  resolveKaaSegmentFallbackUrls,
  resolveDashTemplateUrl,
  rewriteDashManifest,
  rewriteManifestPlaylist,
} from "@/lib/scrape/playback";
import {
  headIsHlsPlaylist,
  headLooksTextual,
  ignoredRangeExceedsLocalSlice,
  parseByteRangeHeader,
  sliceStreamToByteRange,
  sniffUpstreamBody,
  unwrapLeadingPngTransportStream,
  type SniffedProxiedBodyKind,
} from "@/lib/scrape/media-sniff";
import { decodeObfuscatedHlsBody } from "@/lib/scrape/hls-body";
import { fetchScrapePlaybackUpstream } from "@/lib/scrape/playback-fetch";
import { takeProbedHlsPlaylist } from "@/lib/scrape/probed-hls-playlists";
import { cancelResponseBody } from "@/lib/scrape/fetch";
import { resolveScrapePlaybackUpstreamUrl } from "@/lib/scrape/playback-upstream-resolve";
import {
  invalidateVidsrcJwtSession,
  isRetryableVidsrcUpstreamStatus,
} from "@/lib/scrape/vidsrc-playback";
import {
  invalidateVixsrcSession,
  isRetryableVixsrcUpstreamStatus,
} from "@/lib/scrape/vixsrc-playback";
import { isRetryableMegaplayUpstreamStatus } from "@/lib/scrape/megaplay-playback";
import {
  isMegaplayPlaybackRefresh,
  isVidsrcPlaybackRefresh,
  isVixsrcPlaybackRefresh,
} from "@/lib/scrape/playback-refresh";
import {
  loadCaptionResource,
  CaptionResourceError,
} from "@/lib/scrape/caption-resource";
import {
  CaptionFetchError,
  fetchCaptionResponse,
} from "@/lib/scrape/caption-fetch";
import {
  CAPTION_PROCESSOR_VERSION,
  readCaptionResponseText,
} from "@/lib/scrape/caption-processing";
import { anyAbortSignal } from "@/lib/scrape/abort";
import { DOLBY_FALLBACK_HEADER } from "@/lib/scrape/vidrock-dolby";
import {
  hasSingleDolbyTrack,
  repairDolbySegment,
} from "@/lib/scrape/vidrock-dolby-server";

export const maxDuration = 60;

type RouteContext = {
  params: Promise<{
    token: string;
    asset: string;
  }>;
};

const transportStreamResponse = (
  stream: ReadableStream<Uint8Array>,
  offset: number,
  lengthHeader: string | null,
) => {
  const headers = new Headers();
  headers.set("Content-Type", "video/mp2t");
  headers.set("Cache-Control", CACHE_CONTROL_PLAY_MEDIA);
  const length = lengthHeader ? Number(lengthHeader) : Number.NaN;
  if (Number.isFinite(length) && length > offset) {
    headers.set("Content-Length", String(length - offset));
  }
  return new NextResponse(stream, { status: 200, headers });
};

const fetchUpstream = (
  upstreamUrl: string,
  referer: string | undefined,
  rangeHeader: string | null,
  signal: AbortSignal,
  cookies?: string,
) =>
  fetchScrapePlaybackUpstream(upstreamUrl, referer, {
    rangeHeader,
    cookies,
    signal,
    retryAttempts: 1,
    // Must match validation — curlFallback true for hosts that block undici.
    curlFallback: true,
  });

/**
 * When the upstream ignored the client's Range request (200 full-body),
 * compute the local slice bounds when the total length is known. Without it,
 * a 206 could promise more bytes than the upstream actually sends.
 */
const resolveUpstreamIgnoredRange = (
  upstream: Response,
  rangeHeader: string | null,
): { start: number; end: number; total: string } | null => {
  const requestedRange = parseByteRangeHeader(rangeHeader);
  if (!requestedRange || upstream.status !== 200) {
    return null;
  }
  const lengthHeader = upstream.headers.get("content-length");
  const upstreamLength = lengthHeader === null ? NaN : Number(lengthHeader);
  if (!Number.isSafeInteger(upstreamLength) || upstreamLength <= 0) {
    return null;
  }
  const end = Math.min(
    requestedRange.end ?? upstreamLength - 1,
    upstreamLength - 1,
  );
  if (requestedRange.start > end) {
    return null;
  }
  return {
    start: requestedRange.start,
    end,
    total: String(upstreamLength),
  };
};

const refuseUnsatisfiableRange = async (
  stream: ReadableStream<Uint8Array> | null,
  upstream: Response,
): Promise<NextResponse> => {
  if (stream) {
    await stream.cancel().catch(() => undefined);
  } else {
    await cancelResponseBody(upstream);
  }
  return new NextResponse(null, {
    status: 416,
    headers: {
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store",
    },
  });
};

const hasKnownRangeLength = (upstream: Response): boolean => {
  if (upstream.headers.has("content-range")) return true;
  const lengthHeader = upstream.headers.get("content-length");
  if (lengthHeader === null) return false;
  const length = Number(lengthHeader);
  return Number.isSafeInteger(length) && length > 0;
};

export async function GET(request: Request, context: RouteContext) {
  const { token, asset } = await context.params;
  const playback = decodeScrapePlaybackToken(token);

  if (!playback) {
    return NextResponse.json(
      { error: "Invalid playback token" },
      { status: 400 },
    );
  }

  // Signed text intent takes precedence over misleading upstream MIME types and generic sniffing.
  // Legacy signed URLs are recognized by their upstream URL, never by a caller-controlled suffix.
  if (
    playback.assetKind ||
    isProxiedPlayCaption(playback.url) ||
    playback.subtitleFormat
  ) {
    const captionStartedAt = performance.now();
    try {
      if (playback.assetKind === "caption-playlist") {
        const signal = anyAbortSignal(
          request.signal,
          AbortSignal.timeout(10_000),
        );
        const upstream = await fetchCaptionResponse(playback.url, {
          referer: playback.referer,
          cookies: playback.cookies,
          signal,
        });
        try {
          if (!upstream.response.ok)
            throw new CaptionFetchError(
              upstream.response.status >= 500
                ? "http-transient"
                : "http-permanent",
              upstream.response.status,
            );
          const text = await readCaptionResponseText(upstream.response, signal);
          if (
            !text
              .replace(/^\uFEFF/, "")
              .trimStart()
              .startsWith("#EXTM3U")
          )
            throw new CaptionResourceError("invalid-content");
          return new NextResponse(
            rewriteManifestPlaylist(
              text,
              upstream.url,
              playback.referer,
              playback.refresh,
              undefined,
              true,
              playback.cookies,
            ),
            {
              headers: {
                "Content-Type": "application/vnd.apple.mpegurl",
                "Cache-Control": "private, max-age=30",
              },
            },
          );
        } finally {
          await upstream.dispose();
        }
      }
      const result = await loadCaptionResource(playback, request.signal);
      console.info(
        JSON.stringify({
          tag: "caption",
          host: new URL(playback.url).hostname,
          transport: playback.assetKind ?? "legacy-sidecar",
          cache: result.cache,
          cues: result.value.outputCueCount,
          removed: result.value.removedCueCount,
          warnings: result.value.warnings,
          version: CAPTION_PROCESSOR_VERSION,
          msTotal: Math.round(performance.now() - captionStartedAt),
        }),
      );
      return new NextResponse(result.value.text, {
        headers: {
          "Content-Type": "text/vtt; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
          "Cache-Control":
            result.cache === "stale" ? "no-store" : "private, max-age=3600",
          "X-Caption-Status": result.cache === "stale" ? "degraded" : "ready",
          "X-Caption-Version": CAPTION_PROCESSOR_VERSION,
        },
      });
    } catch (error) {
      const code = request.signal.aborted
        ? "aborted"
        : error instanceof Error && error.name === "TimeoutError"
          ? "timeout"
          : error &&
              typeof error === "object" &&
              "code" in error &&
              typeof error.code === "string"
            ? error.code
            : "network";
      const status =
        code === "aborted"
          ? 499
          : code === "timeout"
            ? 504
            : error instanceof CaptionResourceError
              ? error.status
              : code === "unsafe-target"
                ? 403
                : 502;
      console.info(
        JSON.stringify({
          tag: "caption",
          host: new URL(playback.url).hostname,
          code,
          version: CAPTION_PROCESSOR_VERSION,
          msTotal: Math.round(performance.now() - captionStartedAt),
        }),
      );
      return NextResponse.json(
        { error: "Captions could not be loaded", code },
        { status, headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  const rangeHeader = request.headers.get("range");

  const startedAt = performance.now();
  let firstUpstreamMs: number | null = null;
  let sessionReminted = false;
  let currentUpstreamUrl = playback.url;

  const logEvent = (
    kind: string,
    status: number,
    extra?: Record<string, unknown>,
  ) => {
    console.info(
      JSON.stringify({
        tag: "scrape-play",
        provider: playback.vidrockDolbySegment
          ? "vidrock"
          : (playback.refresh?.providerId ?? "none"),
        host: (() => {
          try {
            return new URL(currentUpstreamUrl).hostname;
          } catch {
            return null;
          }
        })(),
        asset,
        status,
        kind,
        msToUpstream:
          firstUpstreamMs === null ? null : Math.round(firstUpstreamMs),
        msTotal: Math.round(performance.now() - startedAt),
        sessionReminted,
        rangeRequested: rangeHeader,
        ...extra,
      }),
    );
  };

  const hlsResponse = (
    body: string,
    upstreamUrl: string,
    status: number,
    fromProbe = false,
  ) => {
    const rewritten = rewriteManifestPlaylist(
      body,
      upstreamUrl,
      playback.referer,
      playback.refresh,
      undefined,
      false,
      playback.cookies,
    );
    logEvent("hls-manifest", status, { fromProbe });
    return new NextResponse(rewritten, {
      status,
      headers: {
        "Content-Type": "application/vnd.apple.mpegurl",
        "Cache-Control": CACHE_CONTROL_PLAY_HLS_MANIFEST,
        ...(fromProbe && { "Server-Timing": "hls-probe;desc=hit" }),
      },
    });
  };

  try {
    const playbackUrl = resolveDashTemplateUrl(playback.url, request.url);
    const upstreamSignal = playUpstreamAbortSignal(
      playbackUrl,
      request.signal,
      asset,
    );
    let upstreamUrl = await resolveScrapePlaybackUpstreamUrl(
      playbackUrl,
      playback.refresh,
    );
    currentUpstreamUrl = upstreamUrl;

    if (rangeHeader === null && !playback.vidrockDolbySegment) {
      const cachedPlaylist = takeProbedHlsPlaylist(
        upstreamUrl,
        playback.referer,
        playback.cookies,
      );
      if (cachedPlaylist)
        return hlsResponse(cachedPlaylist, upstreamUrl, 200, true);
    }

    let upstream = await fetchUpstream(
      upstreamUrl,
      playback.referer,
      rangeHeader,
      upstreamSignal,
      playback.cookies,
    );
    firstUpstreamMs = performance.now() - startedAt;

    if (upstream.status === 403) {
      const fallbackUrls = resolveKaaSegmentFallbackUrls(upstreamUrl);
      for (const fallbackUrl of fallbackUrls) {
        await cancelResponseBody(upstream);
        upstreamUrl = fallbackUrl;
        currentUpstreamUrl = upstreamUrl;
        upstream = await fetchUpstream(
          upstreamUrl,
          playback.referer,
          rangeHeader,
          upstreamSignal,
          playback.cookies,
        );
        if (upstream.ok || upstream.status !== 403) {
          break;
        }
      }
    }

    if (
      !upstream.ok &&
      isVidsrcPlaybackRefresh(playback.refresh) &&
      isRetryableVidsrcUpstreamStatus(upstream.status)
    ) {
      await cancelResponseBody(upstream);
      invalidateVidsrcJwtSession(playback.refresh);
      sessionReminted = true;
      upstreamUrl = await resolveScrapePlaybackUpstreamUrl(
        playbackUrl,
        playback.refresh,
        { force: true },
      );
      currentUpstreamUrl = upstreamUrl;
      upstream = await fetchUpstream(
        upstreamUrl,
        playback.referer,
        rangeHeader,
        upstreamSignal,
        playback.cookies,
      );
    }

    if (
      !upstream.ok &&
      isVixsrcPlaybackRefresh(playback.refresh) &&
      isRetryableVixsrcUpstreamStatus(upstream.status)
    ) {
      await cancelResponseBody(upstream);
      invalidateVixsrcSession(playback.refresh);
      sessionReminted = true;
      upstreamUrl = await resolveScrapePlaybackUpstreamUrl(
        playbackUrl,
        playback.refresh,
        { force: true },
      );
      currentUpstreamUrl = upstreamUrl;
      upstream = await fetchUpstream(
        upstreamUrl,
        playback.referer,
        rangeHeader,
        upstreamSignal,
        playback.cookies,
      );
    }

    if (
      !upstream.ok &&
      isMegaplayPlaybackRefresh(playback.refresh) &&
      isRetryableMegaplayUpstreamStatus(upstream.status)
    ) {
      await cancelResponseBody(upstream);
      sessionReminted = true;
      upstreamUrl = await resolveScrapePlaybackUpstreamUrl(
        playbackUrl,
        playback.refresh,
      );
      currentUpstreamUrl = upstreamUrl;
      upstream = await fetchUpstream(
        upstreamUrl,
        playback.referer,
        rangeHeader,
        upstreamSignal,
        playback.cookies,
      );
    }

    if (!upstream.ok) {
      const body = await upstream.text().catch(() => "");
      logEvent("upstream-error", upstream.status);
      return new NextResponse(body, { status: upstream.status });
    }

    const upstreamContentType = upstream.headers.get("content-type");

    if (
      playback.vidrockDolbySegment &&
      !rangeHeader &&
      upstream.status === 200 &&
      upstream.body
    ) {
      const { stream, offset } = await unwrapLeadingPngTransportStream(
        upstream.body,
      );
      const sniff = await sniffUpstreamBody(stream, 8192);

      if (sniff.kind === "mpeg-ts") {
        if (!hasSingleDolbyTrack(sniff.head)) {
          return transportStreamResponse(
            sniff.stream,
            offset,
            upstream.headers.get("content-length"),
          );
        }

        const repair = await repairDolbySegment(sniff.stream, request.signal);
        if (!repair) {
          logEvent("dolby-segment-too-large", 502);
          return new NextResponse(null, { status: 502 });
        }

        const { body, converted } = repair;
        logEvent(converted ? "dolby-aac" : "dolby-wasm-fallback", 200);
        return new NextResponse(body, {
          headers: {
            "Content-Type": "video/mp2t",
            "Cache-Control": converted ? CACHE_CONTROL_PLAY_MEDIA : "no-store",
            ...(!converted && { [DOLBY_FALLBACK_HEADER]: "1" }),
          },
        });
      }
      upstream = new Response(sniff.stream, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: upstream.headers,
      });
    }

    if (
      upstream.body &&
      upstreamContentType?.toLowerCase().includes("image/png")
    ) {
      const unwrapped = await unwrapLeadingPngTransportStream(upstream.body);
      if (unwrapped.offset > 0) {
        logEvent("png-wrapped-ts", 200, { pngBytes: unwrapped.offset });
        return transportStreamResponse(
          unwrapped.stream,
          unwrapped.offset,
          upstream.headers.get("content-length"),
        );
      }
      upstream = new Response(unwrapped.stream, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: upstream.headers,
      });
    }

    if (isDashManifestResponse(upstreamUrl, upstreamContentType)) {
      const manifest = await upstream.text();
      const rewritten = rewriteDashManifest(
        manifest,
        upstreamUrl,
        playback.referer,
        playback.refresh,
      );

      logEvent("dash-manifest", upstream.status);
      return new NextResponse(rewritten, {
        status: upstream.status,
        headers: {
          "Content-Type": "application/dash+xml",
          "Cache-Control": cacheControlForProxiedPlayAsset(upstreamUrl, asset),
        },
      });
    }

    const tryAsPlaylist =
      isPlaylistResponse(upstreamUrl, upstreamContentType) ||
      (!isDisguisedHlsSegment(upstreamUrl) &&
        isAmbiguousPlaylistContentType(upstreamContentType));

    // Body-sniff playlist candidates: extension-less MPEG-TS/MP4 upstreams
    // (vidrock workers, kyren /v1/hls/s/) advertise text/html or match
    // looksLikeHlsStreamUrl, and decoding them as text corrupts every byte
    // that is not valid UTF-8 (U+FFFD replacement).
    let sniffedStream: ReadableStream<Uint8Array> | null = null;
    let sniffedKind: SniffedProxiedBodyKind = "other";
    let sniffHead: Uint8Array | null = null;
    let disguisedPlaylist = false;
    // Image-extension URLs are usually MPEG-TS. MoviesAPI also serves the
    // media playlist itself as .webp, so a playlist head must be rewritten
    // before the binary passthrough.
    if (!tryAsPlaylist && isDisguisedHlsSegment(upstreamUrl) && upstream.body) {
      const sniff = await sniffUpstreamBody(upstream.body);
      sniffHead = sniff.head;
      if (headIsHlsPlaylist(sniff.head)) {
        sniffedStream = sniff.stream;
        disguisedPlaylist = true;
      } else if (sniff.kind === "mpeg-ts" || sniff.kind === "mp4") {
        sniffedStream = sniff.stream;
        sniffedKind = sniff.kind;
      } else {
        const unwrapped = await unwrapLeadingPngTransportStream(sniff.stream);
        if (unwrapped.offset > 0) {
          logEvent("png-wrapped-ts", 200, { pngBytes: unwrapped.offset });
          return transportStreamResponse(
            unwrapped.stream,
            unwrapped.offset,
            upstream.headers.get("content-length"),
          );
        }
        upstream = new Response(unwrapped.stream, {
          status: upstream.status,
          statusText: upstream.statusText,
          headers: upstream.headers,
        });
      }
    }
    if (tryAsPlaylist && upstream.body && !sniffedStream) {
      const sniff = await sniffUpstreamBody(upstream.body);
      sniffedStream = sniff.stream;
      sniffedKind = sniff.kind;
      sniffHead = sniff.head;
    }

    if (ignoredRangeExceedsLocalSlice(rangeHeader, upstream.status)) {
      logEvent("range-unsatisfied", 416);
      return refuseUnsatisfiableRange(sniffedStream, upstream);
    }

    if (sniffedKind === "mpeg-ts" || sniffedKind === "mp4") {
      const headers = new Headers();
      headers.set(
        "Content-Type",
        sniffedKind === "mpeg-ts" ? "video/mp2t" : "video/mp4",
      );
      headers.set("Cache-Control", CACHE_CONTROL_PLAY_MEDIA);

      const ignoredRange = resolveUpstreamIgnoredRange(upstream, rangeHeader);
      if (ignoredRange) {
        headers.set(
          "Content-Range",
          `bytes ${ignoredRange.start}-${ignoredRange.end}/${ignoredRange.total}`,
        );
        headers.set("Accept-Ranges", "bytes");
        headers.set(
          "Content-Length",
          String(ignoredRange.end - ignoredRange.start + 1),
        );
        logEvent("binary-sliced", 206, {
          sniffed: sniffedKind,
          byteStart: ignoredRange.start,
          byteEnd: ignoredRange.end,
        });
        return new NextResponse(
          sliceStreamToByteRange(
            sniffedStream as ReadableStream<Uint8Array>,
            ignoredRange.start,
            ignoredRange.end,
          ),
          { status: 206, headers },
        );
      }

      for (const key of ["content-length", "content-range"] as const) {
        const value = upstream.headers.get(key);
        if (value) {
          headers.set(key, value);
        }
      }
      if (
        !upstream.headers.get("accept-ranges") &&
        hasKnownRangeLength(upstream)
      ) {
        headers.set("Accept-Ranges", "bytes");
      }

      logEvent("binary-media", upstream.status, { sniffed: sniffedKind });
      return new NextResponse(sniffedStream as ReadableStream<Uint8Array>, {
        status: upstream.status,
        headers,
      });
    }

    if (
      sniffedStream &&
      sniffHead &&
      !disguisedPlaylist &&
      !headLooksTextual(sniffHead)
    ) {
      const headers = new Headers();
      headers.set(
        "Content-Type",
        upstreamContentType ?? "application/octet-stream",
      );
      headers.set("Cache-Control", CACHE_CONTROL_PLAY_MEDIA);
      const lengthHeader = upstream.headers.get("content-length");
      if (lengthHeader) {
        headers.set("Content-Length", lengthHeader);
      }
      logEvent("binary-media", upstream.status, { sniffed: "opaque" });
      return new NextResponse(sniffedStream, {
        status: upstream.status,
        headers,
      });
    }

    if (tryAsPlaylist || disguisedPlaylist) {
      const rawPlaylist = sniffedStream
        ? await new Response(sniffedStream).text()
        : await upstream.text();
      const playlist = decodeObfuscatedHlsBody(rawPlaylist);
      const isHls = playlist.includes("#EXTM3U");
      const isDash =
        !isHls && (playlist.includes("<MPD") || /\bmpd\b/i.test(playlist));

      if (isHls) {
        return hlsResponse(playlist, upstreamUrl, upstream.status);
      }

      if (isDash) {
        const rewritten = rewriteDashManifest(
          playlist,
          upstreamUrl,
          playback.referer,
          playback.refresh,
        );

        logEvent("dash-manifest-sniffed", upstream.status);
        return new NextResponse(rewritten, {
          status: upstream.status,
          headers: {
            "Content-Type": "application/dash+xml",
            "Cache-Control": cacheControlForProxiedPlayAsset(
              upstreamUrl,
              asset,
            ),
          },
        });
      }

      if (isPlaylistResponse(upstreamUrl, upstreamContentType)) {
        logEvent("invalid-hls-manifest", 502);
        return NextResponse.json(
          { error: "Upstream returned an invalid HLS manifest" },
          { status: 502, headers: { "Cache-Control": "no-store" } },
        );
      }

      // Ambiguous CT but not a manifest — return text as-is.
      logEvent("text-asset", upstream.status);
      return new NextResponse(playlist, {
        status: upstream.status,
        headers: {
          ...(upstreamContentType
            ? { "Content-Type": upstreamContentType }
            : {}),
          "Cache-Control": cacheControlForProxiedPlayAsset(upstreamUrl, asset),
        },
      });
    }

    const headers = new Headers();
    const passthrough = [
      "content-length",
      "content-range",
      "accept-ranges",
    ] as const;

    for (const key of passthrough) {
      const value = upstream.headers.get(key);
      if (value) {
        headers.set(key, value);
      }
    }

    const contentType = contentTypeForProxiedAsset(
      upstreamUrl,
      upstream.headers.get("content-type"),
      asset,
    );
    if (contentType) {
      headers.set("Content-Type", contentType);
    }

    headers.set(
      "Cache-Control",
      cacheControlForProxiedPlayAsset(upstreamUrl, asset),
    );

    // Synthesize seekability when the upstream omits range metadata.
    if (
      !upstream.headers.get("accept-ranges") &&
      hasKnownRangeLength(upstream)
    ) {
      headers.set("Accept-Ranges", "bytes");
    }

    const isSrtCaption = isProxiedPlaySrtCaption(upstreamUrl, asset);
    const rawText =
      playback.subtitleFormat === "ass" ||
      /\.ass(?:[?#].*)?$/i.test(upstreamUrl) ||
      isSrtCaption ||
      /\.vtt(?:[?#].*)?$/i.test(upstreamUrl) ||
      /\.wtt(?:[?#].*)?$/i.test(upstreamUrl)
        ? await upstream.text()
        : null;

    if (rawText === null && upstream.status === 200 && upstream.body) {
      // Upstream ignored the client's Range request (200 full-body) —
      // slice locally so byte-range consumers still get a deterministic 206.
      const ignoredRange = resolveUpstreamIgnoredRange(upstream, rangeHeader);
      if (ignoredRange) {
        headers.set(
          "Content-Range",
          `bytes ${ignoredRange.start}-${ignoredRange.end}/${ignoredRange.total}`,
        );
        headers.set(
          "Content-Length",
          String(ignoredRange.end - ignoredRange.start + 1),
        );
        logEvent("binary-sliced", 206, {
          byteStart: ignoredRange.start,
          byteEnd: ignoredRange.end,
        });
        return new NextResponse(
          sliceStreamToByteRange(
            upstream.body,
            ignoredRange.start,
            ignoredRange.end,
          ),
          { status: 206, headers },
        );
      }
    }

    const body =
      rawText !== null
        ? playback.subtitleFormat === "ass" ||
          /\.ass(?:[?#].*)?$/i.test(upstreamUrl)
          ? convertAssToVtt(rawText)
          : isSrtCaption
            ? convertSrtToVtt(rawText)
            : decodeObfuscatedHlsBody(rawText)
        : upstream.body;

    if (typeof body === "string") {
      headers.delete("content-length");
      headers.delete("content-range");
      headers.delete("accept-ranges");
    }

    logEvent(
      rawText !== null ? "caption-text" : "media-passthrough",
      upstream.status,
    );
    return new NextResponse(body, {
      status: upstream.status,
      headers,
    });
  } catch (error) {
    if (request.signal.aborted) {
      logEvent("client-abort", 499);
      return new NextResponse(null, { status: 499 });
    }
    console.error("Scrape playback proxy failed:", error);
    logEvent("exception", 502);
    return NextResponse.json(
      { error: "Failed to proxy scraped stream" },
      { status: 502 },
    );
  }
}
