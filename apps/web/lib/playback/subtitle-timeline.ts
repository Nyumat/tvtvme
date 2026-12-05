import {
  englishTrackScore,
  isEnglishSubtitlePreference,
  pickTrackIndexByLanguage,
  trackMatchesLanguage,
  type TrackLanguageFields,
} from "@/lib/playback/track-matching";

export const MIN_SUBTITLE_TIMELINE_SECONDS = 60;

export type SubtitleTimelineTrack = TrackLanguageFields & {
  id: string;
  cueEndSeconds?: number | null;
};

const cuePartsToSeconds = (
  hours: string | undefined,
  minutes: string | undefined,
  seconds: string | undefined,
  fraction: string | undefined,
): number | null => {
  if (minutes == null || seconds == null) {
    return null;
  }

  const hourValue = Number(hours ?? 0);
  const minuteValue = Number(minutes);
  const secondValue = Number(seconds);
  if (
    minuteValue >= 60 ||
    secondValue >= 60 ||
    !Number.isFinite(hourValue) ||
    !Number.isFinite(minuteValue) ||
    !Number.isFinite(secondValue)
  ) {
    return null;
  }

  const millis = fraction ? Number(fraction.padEnd(3, "0").slice(0, 3)) : 0;
  return hourValue * 3600 + minuteValue * 60 + secondValue + millis / 1000;
};

/** End time of the last cue. Accepts `hh:mm:ss.mmm`, `mm:ss.mmm`, and SRT commas. */
export const lastCueEndSeconds = (body: string): number | null => {
  const cueArrow =
    /(?:(\d{1,3}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?\s*-->\s*(?:(\d{1,3}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?/g;
  let last: number | null = null;

  for (const match of body.matchAll(cueArrow)) {
    const end = cuePartsToSeconds(match[5], match[6], match[7], match[8]);
    if (end != null) {
      last = end;
    }
  }

  return last;
};

/**
 * Among English tracks that have a cue end, the one closest to `durationSeconds`.
 * Ties keep the higher English score, then the earlier track.
 * A single English track is that choice. A large gap still returns it.
 */
export const pickClosestEnglishTrackId = (
  tracks: readonly SubtitleTimelineTrack[],
  durationSeconds: number,
): string | null => {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return null;
  }

  let best: { id: string; gap: number; score: number } | null = null;

  for (const track of tracks) {
    const score = englishTrackScore(track);
    const cueEnd = track.cueEndSeconds;
    if (score <= 0 || cueEnd == null || !Number.isFinite(cueEnd)) {
      continue;
    }

    const gap = Math.abs(cueEnd - durationSeconds);
    if (!best || gap < best.gap || (gap === best.gap && score > best.score)) {
      best = { id: track.id, gap, score };
    }
  }

  return best?.id ?? null;
};

export const preferredSubtitleIndex = <
  T extends TrackLanguageFields & { id?: string | number },
>(
  tracks: readonly T[],
  preferred: string,
  closestEnglishTrackId?: string | null,
): number | null => {
  if (closestEnglishTrackId && isEnglishSubtitlePreference(preferred)) {
    const chosen = tracks.findIndex(
      (track) =>
        track.id === closestEnglishTrackId &&
        trackMatchesLanguage(track, "english"),
    );
    if (chosen >= 0) {
      return chosen;
    }
  }

  return pickTrackIndexByLanguage(tracks, preferred);
};

type ClosestEnglishChoice = {
  scopeKey: string;
  sourceKey: string;
  trackId: string;
};

let closestEnglishChoice: ClosestEnglishChoice | null = null;
const closestEnglishListeners = new Set<() => void>();

const notifyClosestEnglishListeners = (): void => {
  for (const listener of closestEnglishListeners) {
    listener();
  }
};

export const readClosestEnglishTrackId = (
  scopeKey: string,
  sourceKey: string,
): string | null => {
  if (
    !closestEnglishChoice ||
    closestEnglishChoice.scopeKey !== scopeKey ||
    closestEnglishChoice.sourceKey !== sourceKey
  ) {
    return null;
  }

  return closestEnglishChoice.trackId;
};

export const publishClosestEnglishTrackId = (
  scopeKey: string,
  sourceKey: string,
  trackId: string,
): void => {
  if (
    closestEnglishChoice?.scopeKey === scopeKey &&
    closestEnglishChoice.sourceKey === sourceKey &&
    closestEnglishChoice.trackId === trackId
  ) {
    return;
  }

  closestEnglishChoice = { scopeKey, sourceKey, trackId };
  notifyClosestEnglishListeners();
};

export const clearClosestEnglishTrackId = (
  scopeKey: string,
  sourceKey: string,
): void => {
  if (
    !closestEnglishChoice ||
    closestEnglishChoice.scopeKey !== scopeKey ||
    closestEnglishChoice.sourceKey !== sourceKey
  ) {
    return;
  }

  closestEnglishChoice = null;
  notifyClosestEnglishListeners();
};

export const subscribeClosestEnglishSubtitle = (
  listener: () => void,
): (() => void) => {
  closestEnglishListeners.add(listener);
  return () => {
    closestEnglishListeners.delete(listener);
  };
};

export const resetClosestEnglishSubtitleForTests = (): void => {
  closestEnglishChoice = null;
  closestEnglishListeners.clear();
};
