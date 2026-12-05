"use client";

import { useEffect, useMemo, useRef } from "react";

import {
  applyMoviSubtitlePreference,
  readActiveMoviSubtitlePreference,
  resolvePreferredSubtitleLang,
} from "@/lib/playback/movi-subtitle-preference";
import {
  readClosestEnglishTrackId,
  subscribeClosestEnglishSubtitle,
} from "@/lib/playback/subtitle-timeline";
import { trackMatchesLanguage } from "@/lib/playback/track-matching";
import type { PlaybackProgressKey } from "@/lib/playback/progress-storage";
import {
  getTrackPreferences,
  trackPreferenceStorageKey,
  updateTrackPreferences,
} from "@/lib/playback/track-preferences-storage";
import type { MoviPlayerElement } from "@/lib/player/player-element";

const MOVI_SUBTITLE_APPLY_DELAYS_MS = [0, 250, 1000, 2500] as const;

export function useMoviPlaybackTrackPreferences(
  player: MoviPlayerElement | null,
  progressKey: PlaybackProgressKey,
  sourceKey: string,
  options?: {
    preferEnglishSubtitles?: boolean;
    preferredAudioLang?: string | null;
  },
): void {
  const scopeKey = useMemo(
    () => trackPreferenceStorageKey(progressKey),
    [progressKey.contentId, progressKey.mediaType],
  );
  // Destructure options so the effect below depends on stable primitives —
  // the engine passes a fresh object literal every render, which used to
  // resubscribe listeners + reschedule the 0/250/1000/2500ms apply timers
  // on every parent render (timeupdate → setCurrentTime → rerender).
  const { preferEnglishSubtitles, preferredAudioLang } = options ?? {};
  const applyingRef = useRef(false);
  const appliedForSourceRef = useRef<string | null>(null);
  const sawMatchingMuxedRef = useRef(false);
  const timelinePendingRef = useRef(false);

  useEffect(() => {
    appliedForSourceRef.current = null;
    sawMatchingMuxedRef.current = false;
  }, [sourceKey]);

  useEffect(() => {
    if (!player) {
      return;
    }

    let disposed = false;
    const timers: number[] = [];

    const clearTimers = () => {
      for (const timer of timers) {
        window.clearTimeout(timer);
      }
      timers.length = 0;
    };

    const scheduleApply = () => {
      clearTimers();
      for (const delay of MOVI_SUBTITLE_APPLY_DELAYS_MS) {
        const timer = window.setTimeout(() => {
          void tryApply();
        }, delay);
        timers.push(timer);
      }
    };

    const tryApply = async () => {
      if (disposed || applyingRef.current) {
        return;
      }

      const stored = getTrackPreferences(scopeKey)?.subtitleLang;
      if (stored === "off") {
        appliedForSourceRef.current = sourceKey;
        return;
      }

      const preferred = resolvePreferredSubtitleLang(scopeKey, {
        preferEnglishSubtitles,
        preferredAudioLang,
      });
      if (!preferred || preferred === "off") {
        return;
      }

      const hasTracks =
        (player.getSubtitleLangs?.().length ?? 0) > 0 ||
        (player.getSubtitleTracks?.().length ?? 0) > 0;
      if (!hasTracks) {
        return;
      }

      applyingRef.current = true;
      try {
        const applied = await applyMoviSubtitlePreference(player, preferred, {
          closestEnglishTrackId: readClosestEnglishTrackId(scopeKey, sourceKey),
        });
        if (applied) {
          appliedForSourceRef.current = sourceKey;
        }
      } finally {
        applyingRef.current = false;
        if (timelinePendingRef.current && !disposed) {
          timelinePendingRef.current = false;
          void tryApply();
        }
      }
    };

    const matchingMuxedTrack = (): boolean => {
      const preferred = resolvePreferredSubtitleLang(scopeKey, {
        preferEnglishSubtitles,
        preferredAudioLang,
      });
      if (!preferred || preferred === "off") {
        return false;
      }

      return (player.getSubtitleTracks?.() ?? []).some((track) =>
        trackMatchesLanguage(
          {
            language: track.language,
            label: track.label,
            lang: track.language,
          },
          preferred,
        ),
      );
    };

    const persistSubtitlePreference = () => {
      if (disposed) {
        return;
      }

      const subtitleLang = readActiveMoviSubtitlePreference(player);
      updateTrackPreferences(scopeKey, { subtitleLang });

      if (subtitleLang === "off") {
        clearTimers();
        appliedForSourceRef.current = sourceKey;
      }
    };

    const handleTracksChange = () => {
      const muxedNow = matchingMuxedTrack();
      const muxedArrived = muxedNow && !sawMatchingMuxedRef.current;
      sawMatchingMuxedRef.current = muxedNow;
      if (appliedForSourceRef.current === sourceKey && !muxedArrived) {
        return;
      }
      scheduleApply();
    };

    const handleTimelineChoice = () => {
      if (disposed) {
        return;
      }
      if (applyingRef.current) {
        timelinePendingRef.current = true;
        return;
      }
      void tryApply();
    };

    player.addEventListener("trackschange", handleTracksChange);
    player.addEventListener("loadeddata", handleTracksChange);
    player.addEventListener("subtitletrackchange", persistSubtitlePreference);
    const unsubscribeTimeline =
      subscribeClosestEnglishSubtitle(handleTimelineChoice);

    scheduleApply();

    return () => {
      disposed = true;
      clearTimers();
      unsubscribeTimeline();
      player.removeEventListener("trackschange", handleTracksChange);
      player.removeEventListener("loadeddata", handleTracksChange);
      player.removeEventListener(
        "subtitletrackchange",
        persistSubtitlePreference,
      );
    };
  }, [preferEnglishSubtitles, preferredAudioLang, player, scopeKey, sourceKey]);
}
