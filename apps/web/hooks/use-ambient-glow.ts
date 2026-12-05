"use client";

import { useEffect, useRef } from "react";

const SAMPLE_WIDTH = 160;
const SAMPLE_HEIGHT = 90;

type UseAmbientGlowOptions = {
  active: boolean;
  intervalMs?: number;
};

export function useAmbientGlow(
  getVideo: () => HTMLVideoElement | null,
  { active, intervalMs = 80 }: UseAmbientGlowOptions,
) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const getVideoRef = useRef(getVideo);
  getVideoRef.current = getVideo;

  useEffect(() => {
    if (!active) {
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    const context = canvas.getContext("2d");
    if (!context) {
      return;
    }

    canvas.width = SAMPLE_WIDTH;
    canvas.height = SAMPLE_HEIGHT;

    let frameId: number | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let boundVideo: HTMLVideoElement | null = null;
    let disposed = false;
    let lastSample = 0;
    const sample = (video: HTMLVideoElement, timestamp: number) => {
      if (
        document.hidden ||
        timestamp - lastSample < intervalMs ||
        video.readyState < 2 ||
        video.videoWidth === 0 ||
        video.paused ||
        video.ended ||
        video.seeking
      ) {
        return;
      }
      lastSample = timestamp;
      try {
        context.drawImage(video, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
      } catch {
        // A frame can be undrawable for one tick after a track/quality switch.
        return;
      }
    };
    const cancel = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (frameId !== null && boundVideo) {
        boundVideo.cancelVideoFrameCallback(frameId);
      }
      frameId = null;
    };
    const schedule = () => {
      cancel();
      if (disposed || document.hidden) return;
      const video = getVideoRef.current();
      if (video !== boundVideo) {
        unbind();
        boundVideo = video;
        if (video) {
          for (const event of [
            "play",
            "pause",
            "ended",
            "loadeddata",
            "seeked",
          ]) {
            video.addEventListener(event, schedule);
          }
        }
      }
      if (!video) {
        timer = setTimeout(schedule, 250);
        return;
      }
      if (video.paused || video.ended) return;
      if (typeof video.requestVideoFrameCallback === "function") {
        frameId = video.requestVideoFrameCallback((timestamp) => {
          frameId = null;
          if (disposed) return;
          sample(video, timestamp);
          schedule();
        });
      } else {
        timer = setTimeout(
          () => {
            timer = null;
            sample(video, performance.now());
            schedule();
          },
          Math.max(16, intervalMs),
        );
      }
    };
    const unbind = () => {
      if (!boundVideo) return;
      for (const event of ["play", "pause", "ended", "loadeddata", "seeked"]) {
        boundVideo.removeEventListener(event, schedule);
      }
    };
    const observer = new MutationObserver(() => {
      if (getVideoRef.current() !== boundVideo) schedule();
    });
    if (canvas.parentElement) {
      observer.observe(canvas.parentElement, {
        childList: true,
        subtree: true,
      });
    }
    document.addEventListener("visibilitychange", schedule);
    schedule();
    return () => {
      disposed = true;
      cancel();
      unbind();
      observer.disconnect();
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [active, intervalMs]);

  return canvasRef;
}
