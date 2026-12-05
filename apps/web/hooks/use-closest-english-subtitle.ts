"use client";

import { useEffect, useMemo, useRef } from "react";

import {
  clearClosestEnglishTrackId,
  lastCueEndSeconds,
  MIN_SUBTITLE_TIMELINE_SECONDS,
  pickClosestEnglishTrackId,
  publishClosestEnglishTrackId,
  type SubtitleTimelineTrack,
} from "@/lib/playback/subtitle-timeline";
import {
  englishTrackScore,
  isEnglishSubtitlePreference,
  isJapaneseAudioPreference,
} from "@/lib/playback/track-matching";
import { getTrackPreferences } from "@/lib/playback/track-preferences-storage";

export type ClosestEnglishSubtitleTrack = {
  id: string;
  src: string;
  lang?: string | null;
  label?: string | null;
  language?: string | null;
};

const cueEndCache = new Map<string, number | null>();

export const resetSubtitleCueEndCacheForTests = (): void => {
  cueEndCache.clear();
};

const loadCueEnd = async (
  src: string,
  signal: AbortSignal,
): Promise<number | null> => {
  const cached = cueEndCache.get(src);
  if (cached !== undefined) {
    return cached;
  }

  try {
    const response = await fetch(src, {
      signal,
      credentials: "same-origin",
    });
    if (signal.aborted) {
      return null;
    }
    if (!response.ok) {
      cueEndCache.set(src, null);
      return null;
    }

    const body = await response.text();
    if (signal.aborted) {
      return null;
    }

    const end = lastCueEndSeconds(body);
    cueEndCache.set(src, end);
    return end;
  } catch {
    if (signal.aborted) {
      return null;
    }
    cueEndCache.set(src, null);
    return null;
  }
};

const shouldMatchEnglishTimeline = (
  scopeKey: string,
  options?: {
    preferEnglishSubtitles?: boolean;
    preferredAudioLang?: string | null;
  },
): boolean => {
  const saved = getTrackPreferences(scopeKey)?.subtitleLang;
  if (saved === "off") {
    return false;
  }
  if (saved) {
    return isEnglishSubtitlePreference(saved);
  }

  return Boolean(
    options?.preferEnglishSubtitles ||
      isJapaneseAudioPreference(options?.preferredAudioLang),
  );
};

export function useClosestEnglishSubtitle(input: {
  tracks: readonly ClosestEnglishSubtitleTrack[];
  duration: number;
  scopeKey: string;
  sourceKey: string;
  preferEnglishSubtitles?: boolean;
  preferredAudioLang?: string | null;
  hasMuxedEnglishTrack?: () => boolean;
}): void {
  const {
    tracks,
    duration,
    scopeKey,
    sourceKey,
    preferEnglishSubtitles,
    preferredAudioLang,
    hasMuxedEnglishTrack,
  } = input;
  const hasMuxedRef = useRef(hasMuxedEnglishTrack);
  hasMuxedRef.current = hasMuxedEnglishTrack;
  const durationRef = useRef(duration);
  durationRef.current = duration;
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;
  const measuredRef = useRef<SubtitleTimelineTrack[] | null>(null);

  const trackSignature = useMemo(
    () =>
      tracks
        .map((track) =>
          [
            track.id,
            track.src,
            track.lang ?? "",
            track.label ?? "",
            track.language ?? "",
          ].join("\u0000"),
        )
        .join("\n"),
    [tracks],
  );

  const durationReady =
    Number.isFinite(duration) && duration > MIN_SUBTITLE_TIMELINE_SECONDS;

  useEffect(() => {
    measuredRef.current = null;
    if (
      !shouldMatchEnglishTimeline(scopeKey, {
        preferEnglishSubtitles,
        preferredAudioLang,
      })
    ) {
      return;
    }
    if (hasMuxedRef.current?.()) {
      clearClosestEnglishTrackId(scopeKey, sourceKey);
      return;
    }
    if (!durationReady) {
      return;
    }

    const english = tracksRef.current.filter(
      (track) => englishTrackScore(track) > 0,
    );
    if (english.length < 2) {
      return;
    }

    const controller = new AbortController();
    let cancelled = false;

    void (async () => {
      const measured = await Promise.all(
        english.map(async (track) => ({
          id: track.id,
          lang: track.lang,
          label: track.label,
          language: track.language,
          cueEndSeconds: await loadCueEnd(track.src, controller.signal),
        })),
      );
      if (cancelled || controller.signal.aborted) {
        return;
      }
      if (hasMuxedRef.current?.()) {
        clearClosestEnglishTrackId(scopeKey, sourceKey);
        return;
      }

      measuredRef.current = measured;
      const trackId = pickClosestEnglishTrackId(measured, durationRef.current);
      if (trackId) {
        publishClosestEnglishTrackId(scopeKey, sourceKey, trackId);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    durationReady,
    preferEnglishSubtitles,
    preferredAudioLang,
    scopeKey,
    sourceKey,
    trackSignature,
  ]);

  useEffect(() => {
    const measured = measuredRef.current;
    if (!measured || !durationReady) {
      return;
    }
    if (hasMuxedRef.current?.()) {
      clearClosestEnglishTrackId(scopeKey, sourceKey);
      return;
    }

    const trackId = pickClosestEnglishTrackId(measured, duration);
    if (trackId) {
      publishClosestEnglishTrackId(scopeKey, sourceKey, trackId);
    }
  }, [duration, durationReady, scopeKey, sourceKey]);
}
