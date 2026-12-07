"use client";

import {
  attachHevcSupport,
  type HevcHlsPluginHandle,
} from "@hevcjs/hlsjs-plugin";

const HEVC_ASSETS = {
  workerUrl: "/hevc/transcode-worker.js",
  wasmUrl: "/hevc/hevc-decode.js",
  wasmBinaryUrl: "/hevc/hevc-decode.wasm",
} as const;

let pending: Promise<HevcHlsPluginHandle | null> | null = null;

// hls.js drops HEVC levels unless this patch exists before `new Hls()`.
export const ensureHevcFallback = () => {
  if (typeof window === "undefined") {
    return Promise.resolve(null);
  }

  pending ??= attachHevcSupport({
    ...HEVC_ASSETS,
    logLevel: "silent",
  }).catch(() => null);

  return pending;
};

export const classicMediaSourceConfig = () =>
  typeof MediaSource === "undefined"
    ? {}
    : { preferManagedMediaSource: false as const };
