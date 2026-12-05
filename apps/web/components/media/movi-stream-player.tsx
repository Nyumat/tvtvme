"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { AmbientGlowLayer } from "@/components/media/ambient-glow-layer";
import { PlayerSurface } from "@/components/media/player-surface";
import { useMoviPlaybackTrackPreferences } from "@/hooks/use-movi-playback-track-preferences";
import { usePlaybackProgress } from "@/hooks/use-playback-progress";
import { useAppSettingsStore } from "@/lib/stores/app-settings-store";
import { loadMoviPlayer } from "@/lib/player/load-player";
import {
  applyMoviSource,
  disposeMoviPlayer,
  isMoviWasmError,
  type MoviPlayerElement,
} from "@/lib/player/player-element";
import {
  getMoviVideoElement,
  hasMoviPaintedFrame,
  resetMoviProgressObservation,
  startMoviPlaybackWatch,
} from "@/lib/player/player-playback-ready";
import { createMediaReadyHandler } from "@/lib/playback/media-ready";
import {
  applyPreferredMoviTracks,
  directEnglishCatalogBody,
  englishCatalogPlayerSubtitles,
  muxedSubtitlesIncludeEnglish,
} from "@/lib/playback/direct-movi-tracks";
import { requestDeferredSubtitlesViaApi } from "@/lib/playback/provider-lookup";
import { useResumePlayback } from "@/lib/playback/use-resume-playback";
import {
  progressStorageKey,
  type PlaybackProgressKey,
} from "@/lib/playback/progress-storage";
import {
  readLivePlayhead,
  rememberLivePlayhead,
  sourceSwitchStartPosition,
} from "@/lib/playback/source-switch-resume";
import {
  registerPlaybackProgressFlush,
  unregisterPlaybackProgressFlush,
} from "@/lib/playback/progress-flush";
import { cn } from "@/lib/utils";

type MoviStreamPlayerProps = {
  src: string;
  poster?: string | null;
  title?: string;
  preferredAudioLang?: string;
  streamLabel?: string;
  progressKey: PlaybackProgressKey;
  onError: (detail?: { kind?: "error" | "timeout" }) => void;
  onMediaReady?: () => void;
  onBufferingChange?: (buffering: boolean) => void;
  onEnded?: () => Promise<boolean>;
  className?: string;
};

const MOVI_STALL_TIMEOUT_MS = 180_000;
const MOVI_TRACK_PREF_DELAY_MS = 1_500;

function MoviStreamPlayerInstance({
  src,
  poster,
  title,
  preferredAudioLang,
  streamLabel,
  progressKey,
  onError,
  onMediaReady,
  onBufferingChange,
  onEnded,
  className,
}: MoviStreamPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<MoviPlayerElement | null>(null);
  const getVideoElement = useCallback(() => {
    const host = playerRef.current;
    return host ? getMoviVideoElement(host) : null;
  }, []);
  const [player, setPlayer] = useState<MoviPlayerElement | null>(null);
  const onErrorRef = useRef(onError);
  const onMediaReadyRef = useRef(onMediaReady);
  const onBufferingChangeRef = useRef(onBufferingChange);
  const onEndedRef = useRef(onEnded);
  const errorReportedRef = useRef(false);
  const readyRef = useRef(false);
  const tracksPreferredRef = useRef(false);
  const { resumeTime, persist, persistImmediate } =
    usePlaybackProgress(progressKey);
  const playbackEnglishSubtitles = useAppSettingsStore(
    (state) => state.playbackEnglishSubtitles,
  );
  const playheadKey = progressStorageKey(progressKey);
  const playheadKeyRef = useRef(playheadKey);
  playheadKeyRef.current = playheadKey;
  const persistRef = useRef(persist);
  const persistImmediateRef = useRef(persistImmediate);
  const progressKeyRef = useRef(progressKey);

  progressKeyRef.current = progressKey;
  persistRef.current = persist;
  persistImmediateRef.current = persistImmediate;
  onErrorRef.current = onError;
  onMediaReadyRef.current = onMediaReady;
  onBufferingChangeRef.current = onBufferingChange;
  onEndedRef.current = onEnded;

  const syncResumeRef = useRef<
    (currentTime?: number) => { hold: boolean; persist: boolean }
  >(() => ({ hold: false, persist: true }));
  const publishMediaReady = useCallback(() => {
    const handler = createMediaReadyHandler(() => {
      onBufferingChangeRef.current?.(false);
      onMediaReadyRef.current?.();
    }, readyRef);
    handler();
  }, []);
  const markMediaReady = useCallback(
    (currentTime?: number) => {
      if (syncResumeRef.current(currentTime).hold) {
        return;
      }
      publishMediaReady();
    },
    [publishMediaReady],
  );
  const resumeTargetSeconds = sourceSwitchStartPosition(
    resumeTime,
    readLivePlayhead(playheadKey),
  );
  const { sync: syncResume } = useResumePlayback({
    targetSeconds: resumeTargetSeconds,
    resetKey: src,
    getMedia: () => {
      const host = playerRef.current;
      return host ? getMoviVideoElement(host) : null;
    },
    seekTo: (seconds) => {
      const host = playerRef.current;
      if (host) {
        host.currentTime = seconds;
      }
    },
    onHoldReleased: publishMediaReady,
  });
  syncResumeRef.current = syncResume;

  const maybePreferEnglishTracks = useCallback(
    (player: MoviPlayerElement) => {
      if (tracksPreferredRef.current) {
        return;
      }
      const result = applyPreferredMoviTracks(player, preferredAudioLang);
      if (result !== "waiting") {
        tracksPreferredRef.current = true;
      }
    },
    [preferredAudioLang],
  );

  useMoviPlaybackTrackPreferences(player, progressKey, src, {
    preferredAudioLang,
    preferEnglishSubtitles: playbackEnglishSubtitles,
  });

  useEffect(() => {
    errorReportedRef.current = false;
    readyRef.current = false;
    tracksPreferredRef.current = false;
    onBufferingChangeRef.current?.(true);
  }, [src, progressKey]);

  useEffect(() => {
    const reportError = (kind: "error" | "timeout" = "error") => {
      if (errorReportedRef.current) {
        return;
      }
      errorReportedRef.current = true;
      onErrorRef.current({ kind });
    };

    const stopWatch = startMoviPlaybackWatch(() => playerRef.current, {
      stallTimeoutMs: MOVI_STALL_TIMEOUT_MS,
      onUnsupported: () => reportError(),
      onGiveUp: () => reportError("timeout"),
      onProgress: () => {
        if (!readyRef.current && playerRef.current) {
          if (hasMoviPaintedFrame(playerRef.current)) {
            markMediaReady();
          }
        }
      },
    });

    const onWindowError = (event: ErrorEvent) => {
      const message = event.message ?? "";
      if (!isMoviWasmError(message)) {
        return;
      }
      reportError();
      event.preventDefault();
    };

    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const message =
        reason instanceof Error
          ? reason.message
          : typeof reason === "string"
            ? reason
            : "";
      if (!isMoviWasmError(message)) {
        return;
      }
      reportError();
      event.preventDefault();
    };

    window.addEventListener("error", onWindowError);
    window.addEventListener("unhandledrejection", onUnhandledRejection);

    return () => {
      stopWatch();
      window.removeEventListener("error", onWindowError);
      window.removeEventListener("unhandledrejection", onUnhandledRejection);
    };
  }, [markMediaReady, src, progressKey]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    tracksPreferredRef.current = false;
    let cancelled = false;
    let trackTimer: number | undefined;
    let decodersReady = false;
    let catalogStarted = false;
    const catalogAbort = new AbortController();

    const attachEnglishCatalog = (el: MoviPlayerElement) => {
      if (catalogStarted || catalogAbort.signal.aborted) {
        return;
      }
      const muxed = el.getSubtitleTracks?.() ?? [];
      if (muxedSubtitlesIncludeEnglish(muxed)) {
        catalogStarted = true;
        return;
      }
      const body = directEnglishCatalogBody(progressKeyRef.current);
      if (!body) {
        catalogStarted = true;
        return;
      }
      catalogStarted = true;
      void requestDeferredSubtitlesViaApi(body, catalogAbort.signal)
        .then((subtitles) => {
          if (catalogAbort.signal.aborted || playerRef.current !== el) {
            return;
          }
          if (muxedSubtitlesIncludeEnglish(el.getSubtitleTracks?.() ?? [])) {
            return;
          }
          const english = englishCatalogPlayerSubtitles(subtitles);
          if (english.length === 0) {
            return;
          }
          el.setExternalSubtitles?.(english);
        })
        .catch(() => undefined);
    };

    const reportError = () => {
      if (errorReportedRef.current || cancelled) {
        return;
      }
      errorReportedRef.current = true;
      onErrorRef.current({ kind: "error" });
    };

    void loadMoviPlayer()
      .then(() => {
        if (cancelled || playerRef.current) {
          return;
        }

        const el = document.createElement("movi-player") as MoviPlayerElement;
        playerRef.current = el;
        setPlayer(el);

        el.addEventListener("error", reportError);
        el.addEventListener("trackschange", () => {
          if (decodersReady) {
            maybePreferEnglishTracks(el);
          }
          attachEnglishCatalog(el);
        });
        el.addEventListener("playing", () => {
          if (hasMoviPaintedFrame(el)) {
            markMediaReady();
          }
        });
        el.addEventListener("timeupdate", (event: Event) => {
          const detail = (event as CustomEvent<number>).detail;
          const currentTime =
            typeof detail === "number" && Number.isFinite(detail)
              ? detail
              : el.currentTime;
          if (!Number.isFinite(currentTime)) {
            return;
          }
          const status = syncResumeRef.current(currentTime);
          if (!status.hold && currentTime > 0 && hasMoviPaintedFrame(el)) {
            markMediaReady(currentTime);
          }
          if (status.persist && currentTime > 0) {
            rememberLivePlayhead(playheadKeyRef.current, currentTime);
            persistRef.current(currentTime, el.duration);
          }
        });
        el.addEventListener("loadeddata", () => {
          decodersReady = true;
          maybePreferEnglishTracks(el);
          const video = getMoviVideoElement(el);
          const currentTime = video?.currentTime ?? el.currentTime;
          syncResumeRef.current(currentTime);
          if (hasMoviPaintedFrame(el)) {
            markMediaReady(currentTime);
          }
        });
        el.addEventListener("statechange", (event: Event) => {
          const state = (event as CustomEvent<string>).detail;
          if (state === "buffering") {
            onBufferingChangeRef.current?.(true);
          } else if (state === "playing") {
            if (!syncResumeRef.current().hold && hasMoviPaintedFrame(el)) {
              onBufferingChangeRef.current?.(false);
            }
          } else if (state === "error") {
            reportError();
          }
        });
        el.addEventListener("ended", () => {
          if (syncResumeRef.current(el.currentTime).persist) {
            persistImmediateRef.current(el.currentTime, el.duration);
          }
          void onEndedRef.current?.();
        });

        container.appendChild(el);
        resetMoviProgressObservation(el);
        applyMoviSource(el, src, poster, title, streamLabel);

        trackTimer = window.setTimeout(() => {
          if (decodersReady) {
            maybePreferEnglishTracks(el);
          }
        }, MOVI_TRACK_PREF_DELAY_MS);
      })
      .catch(reportError);

    return () => {
      cancelled = true;
      catalogAbort.abort();
      if (trackTimer !== undefined) {
        window.clearTimeout(trackTimer);
      }
      disposeMoviPlayer(playerRef.current);
      if (playerRef.current) {
        resetMoviProgressObservation(playerRef.current);
      }
      playerRef.current = null;
      setPlayer(null);
    };
  }, [
    src,
    poster,
    title,
    streamLabel,
    markMediaReady,
    maybePreferEnglishTracks,
  ]);

  useEffect(() => {
    const flush = () => {
      const el = playerRef.current;
      if (!el) {
        return;
      }
      if (!syncResumeRef.current(el.currentTime).persist) {
        return;
      }
      persistImmediateRef.current(el.currentTime, el.duration);
    };
    registerPlaybackProgressFlush(flush);
    return () => unregisterPlaybackProgressFlush(flush);
  }, [src, progressKey]);

  return (
    <div className={cn("relative h-full w-full", className)}>
      <AmbientGlowLayer getVideo={getVideoElement} />
      <PlayerSurface ref={containerRef} />
    </div>
  );
}

export function MoviStreamPlayer(props: MoviStreamPlayerProps) {
  return <MoviStreamPlayerInstance key={props.src} {...props} />;
}

export function prefetchMoviPlayer(): void {
  void loadMoviPlayer();
}
