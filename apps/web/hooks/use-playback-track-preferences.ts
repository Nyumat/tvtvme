"use client";

import type {
  MediaPlayerInstance,
  TextTrackListModeChangeEvent,
} from "@vidstack/react";
import { useEffect, useMemo, useRef, type RefObject } from "react";

import {
  preferredSubtitleIndex,
  readClosestEnglishTrackId,
  subscribeClosestEnglishSubtitle,
} from "@/lib/playback/subtitle-timeline";
import {
  isJapaneseAudioPreference,
  trackMatchesLanguage,
  type TrackLanguageFields,
} from "@/lib/playback/track-matching";
import {
  progressStorageKey,
  type PlaybackProgressKey,
} from "@/lib/playback/progress-storage";
import {
  getTrackPreferences,
  trackPreferenceStorageKey,
  updateTrackPreferences,
  type SubtitleTrackPreference,
} from "@/lib/playback/track-preferences-storage";

type PlayerTextTrack = TrackLanguageFields & {
  id?: string;
  kind?: string;
  mode?: string;
};

type PlayerAudioTrack = TrackLanguageFields & {
  selected?: boolean;
};

const NON_PRIMARY_AUDIO_PATTERN =
  /commentary|description|descriptive|audio description|director|cast|isolated score/i;

export const pickPrimaryAudioTrack = (
  tracks: PlayerAudioTrack[],
  preferredLang?: string | null,
): PlayerAudioTrack | undefined => {
  const primaryTracks = tracks.filter((track) => {
    const description = [track.label, track.language, track.lang]
      .filter(Boolean)
      .join(" ");
    return !NON_PRIMARY_AUDIO_PATTERN.test(description);
  });

  if (preferredLang) {
    const preferred = primaryTracks.find((track) =>
      trackMatchesLanguage(track, preferredLang),
    );
    if (preferred) {
      return preferred;
    }
  }

  return (
    primaryTracks.find((track) => trackMatchesLanguage(track, "english")) ??
    primaryTracks[0]
  );
};

const normalizeAudioTrackLabel = (track: PlayerAudioTrack) => {
  const lang = (track.lang ?? track.language ?? "").trim().toLowerCase();
  const label = (track.label ?? "").trim();
  const labelNorm = label.toLowerCase();

  if (!lang || !label) {
    return;
  }

  const isJapanese =
    lang === "ja" || lang.startsWith("ja-") || lang === "jpn" || lang === "jp";
  const isEnglish = lang === "en" || lang.startsWith("en-") || lang === "eng";

  if (isJapanese && labelNorm.includes("english")) {
    track.label = "Japanese";
    if (track.language && track.language.toLowerCase().includes("english")) {
      track.language = "Japanese";
    }
    return;
  }

  if (isEnglish && labelNorm.includes("japanese")) {
    track.label = "English";
    if (track.language && track.language.toLowerCase().includes("japanese")) {
      track.language = "English";
    }
  }
};

const toTrackArray = <T>(
  tracks: Iterable<T> | { toArray?: () => T[] },
): T[] => {
  if (tracks && typeof tracks === "object" && "toArray" in tracks) {
    return tracks.toArray?.() ?? [];
  }

  return Array.from(tracks as Iterable<T>);
};

const readActiveAudioPreference = (
  player: MediaPlayerInstance,
): string | null => {
  const selected =
    (player as MediaPlayerInstance & { audioTrack?: PlayerAudioTrack | null })
      .audioTrack ??
    toTrackArray<PlayerAudioTrack>(
      (
        player as MediaPlayerInstance & {
          audioTracks?: Iterable<PlayerAudioTrack>;
        }
      ).audioTracks ?? [],
    ).find((track) => track.selected);

  if (!selected) {
    return null;
  }

  return selected.language ?? selected.label ?? selected.lang ?? null;
};

const applySubtitlePreference = (
  player: MediaPlayerInstance,
  preferred: SubtitleTrackPreference | null | undefined,
  closestEnglishTrackId?: string | null,
) => {
  const tracks = toTrackArray<PlayerTextTrack & { mode?: string }>(
    player.textTracks,
  ).filter((track) => track.kind === "subtitles" || track.kind === "captions");

  if (!tracks.length) {
    return;
  }

  if (!preferred || preferred === "off") {
    for (const track of tracks) {
      track.mode = "disabled";
    }
    return;
  }

  const index = preferredSubtitleIndex(
    tracks,
    preferred,
    closestEnglishTrackId,
  );
  if (index == null) {
    return;
  }

  for (const [trackIndex, track] of tracks.entries()) {
    track.mode = trackIndex === index ? "showing" : "disabled";
  }
};

const applyAudioPreference = (
  player: MediaPlayerInstance,
  preferred: string | null | undefined,
) => {
  if (!preferred) {
    return;
  }

  const audioTracks = (
    player as MediaPlayerInstance & {
      audioTracks?: Iterable<PlayerAudioTrack>;
    }
  ).audioTracks;

  if (!audioTracks) {
    return;
  }

  const tracks = toTrackArray<PlayerAudioTrack>(audioTracks);
  const match = tracks.find((track) => trackMatchesLanguage(track, preferred));
  if (!match) {
    return;
  }

  match.selected = true;
};

export function usePlaybackTrackPreferences(
  playerRef: RefObject<MediaPlayerInstance | null>,
  progressKey: PlaybackProgressKey,
  sourceKey: string,
  preferredAudioLang?: string | null,
  options?: { preferEnglishSubtitles?: boolean },
) {
  const scopeKey = useMemo(
    () => trackPreferenceStorageKey(progressKey),
    [progressKey.contentId, progressKey.mediaType],
  );
  const applyingRef = useRef(false);
  const playbackKey = progressStorageKey(progressKey);
  const selectedSubtitle = useRef<{
    playbackKey: string;
    sourceKey: string;
    id: string;
  } | null>(null);

  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;

    const bind = () => {
      if (disposed) {
        return;
      }

      const player = playerRef.current;
      if (!player) {
        return;
      }

      const applySaved = () => {
        const preferences = getTrackPreferences(scopeKey);
        const closestEnglishTrackId = readClosestEnglishTrackId(
          scopeKey,
          sourceKey,
        );

        applyingRef.current = true;
        try {
          const selection = selectedSubtitle.current;
          const exactTrack =
            selection?.playbackKey === playbackKey
              ? player.textTracks
                  .getByKind(["subtitles", "captions"])
                  .find((track) => track.id === selection.id)
              : undefined;
          const awaitingSelectedTrack =
            selection?.playbackKey === playbackKey &&
            selection.sourceKey === sourceKey;

          if (exactTrack) {
            exactTrack.mode = "showing";
          } else if (!awaitingSelectedTrack && preferences) {
            applySubtitlePreference(
              player,
              preferences.subtitleLang,
              closestEnglishTrackId,
            );
          } else if (
            !awaitingSelectedTrack &&
            (options?.preferEnglishSubtitles ||
              isJapaneseAudioPreference(preferredAudioLang))
          ) {
            applySubtitlePreference(player, "english", closestEnglishTrackId);
          }

          const tracks = toTrackArray<PlayerAudioTrack>(
            (
              player as MediaPlayerInstance & {
                audioTracks?: Iterable<PlayerAudioTrack>;
              }
            ).audioTracks ?? [],
          );
          const savedTrack = preferences?.audioLang
            ? tracks.find((track) =>
                trackMatchesLanguage(track, preferences.audioLang!),
              )
            : undefined;
          const savedTrackDescription = savedTrack
            ? [savedTrack.label, savedTrack.language, savedTrack.lang]
                .filter(Boolean)
                .join(" ")
            : "";

          if (
            savedTrack &&
            !NON_PRIMARY_AUDIO_PATTERN.test(savedTrackDescription)
          ) {
            applyAudioPreference(player, preferences?.audioLang);
          } else {
            const primaryTrack = pickPrimaryAudioTrack(
              tracks,
              preferredAudioLang,
            );
            if (primaryTrack) {
              primaryTrack.selected = true;
            }
          }
        } finally {
          applyingRef.current = false;
        }
      };

      const persistSubtitlePreference = (
        event: TextTrackListModeChangeEvent,
      ) => {
        const track = event.detail;
        // Vidstack also emits mode-change while removing a track. Only a
        // caption request from the player controls represents a selection.
        if (
          applyingRef.current ||
          (track.kind !== "subtitles" && track.kind !== "captions") ||
          !event.triggers.hasType("media-text-track-change-request")
        ) {
          return;
        }

        const showing = track.mode === "showing";
        selectedSubtitle.current = showing
          ? { playbackKey, sourceKey, id: track.id }
          : null;
        updateTrackPreferences(scopeKey, {
          subtitleLang: showing ? track.language || track.label : "off",
        });
      };

      const persistAudioPreference = () => {
        if (applyingRef.current) {
          return;
        }

        updateTrackPreferences(scopeKey, {
          audioLang: readActiveAudioPreference(player),
        });
      };

      const { textTracks } = player;
      const audioTracks = (
        player as MediaPlayerInstance & {
          audioTracks?: {
            addEventListener: (type: string, listener: () => void) => void;
            removeEventListener: (type: string, listener: () => void) => void;
          };
        }
      ).audioTracks;

      const normalizeAudioTracks = () => {
        const list = toTrackArray<PlayerAudioTrack>(
          (
            player as MediaPlayerInstance & {
              audioTracks?: Iterable<PlayerAudioTrack>;
            }
          ).audioTracks ?? [],
        );
        for (const track of list) {
          normalizeAudioTrackLabel(track);
        }
      };

      const handleAudioTracksAdd = () => {
        normalizeAudioTracks();
        applySaved();
      };

      textTracks.addEventListener("add", applySaved);
      textTracks.addEventListener("mode-change", persistSubtitlePreference);
      audioTracks?.addEventListener("add", handleAudioTracksAdd);
      audioTracks?.addEventListener("change", persistAudioPreference);
      const unsubscribeTimeline = subscribeClosestEnglishSubtitle(applySaved);

      normalizeAudioTracks();
      applySaved();

      cleanup = () => {
        unsubscribeTimeline();
        textTracks.removeEventListener("add", applySaved);
        textTracks.removeEventListener(
          "mode-change",
          persistSubtitlePreference,
        );
        audioTracks?.removeEventListener("add", handleAudioTracksAdd);
        audioTracks?.removeEventListener("change", persistAudioPreference);
      };
    };

    bind();

    if (!cleanup) {
      const frame = requestAnimationFrame(bind);
      return () => {
        disposed = true;
        cancelAnimationFrame(frame);
        cleanup?.();
      };
    }

    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [
    options?.preferEnglishSubtitles,
    playbackKey,
    playerRef,
    preferredAudioLang,
    scopeKey,
    sourceKey,
  ]);
}
