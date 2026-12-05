import { languages } from "@/lib/languages";

export type TrackLanguageFields = {
  language?: string | null;
  label?: string | null;
  lang?: string | null;
};

export const normalizeTrackLanguage = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");

const ENGLISH_LANGUAGE = /^(?:en|eng|english)(?:[-_][a-z]{2})?$/i;
const ENGLISH_WORD = /(?:^|[^a-z0-9])(?:en|eng|english)(?=$|[^a-z0-9])/i;
const OTHER_LANGUAGE_WORDS = new Set(
  languages
    .filter((language) => language.iso_639_1 !== "en")
    .flatMap((language) => [
      language.iso_639_1,
      ...language.english_name.toLowerCase().split(/;\s*/),
    ]),
);
const COMBINED_LANGUAGE =
  /\b(?:zho|chi|chinese|mandarin|cantonese|jpn|kor|fra|fre|spa|deu|ger|por|ara|rus|hin|dual|bilingual|multilingual)\b|中文|双语|雙語/i;
const HEARING_IMPAIRED_WORD = new Set(["hi", "sdh"]);

const hasOtherLanguage = (value: string): boolean => {
  const description = value
    .replace(/\ben[-_][a-z]{2}\b/gi, "English")
    .replace(/_/g, " ");
  return (
    COMBINED_LANGUAGE.test(description) ||
    (description.toLowerCase().match(/[a-z]+/g) ?? []).some(
      (word) =>
        !HEARING_IMPAIRED_WORD.has(word) && OTHER_LANGUAGE_WORDS.has(word),
    )
  );
};

const isCombinedEnglishLabel = (value: string): boolean =>
  ENGLISH_WORD.test(value) && hasOtherLanguage(value);

const prefersEnglishRanking = (preferred: string): boolean =>
  ENGLISH_LANGUAGE.test(preferred.trim()) || isCombinedEnglishLabel(preferred);

export const englishTrackScore = (track: TrackLanguageFields): number => {
  const fields = [track.language, track.label, track.lang].filter(
    (value): value is string => typeof value === "string" && value.length > 0,
  );
  if (!fields.some((value) => ENGLISH_WORD.test(value))) return 0;
  // A combined label such as "Chinese + English" is not an English track,
  // even when the provider tags it "en".
  if (fields.some(hasOtherLanguage)) {
    return 0;
  }
  return fields.some((value) => ENGLISH_LANGUAGE.test(value.trim())) ? 3 : 2;
};

export const isEnglishSubtitlePreference = (
  value: string | null | undefined,
): boolean =>
  Boolean(
    value &&
      value !== "off" &&
      (englishTrackScore({ lang: value }) > 0 || isCombinedEnglishLabel(value)),
  );

export const trackMatchesLanguage = (
  track: TrackLanguageFields,
  preferred: string,
): boolean => {
  if (prefersEnglishRanking(preferred)) {
    return englishTrackScore(track) > 0;
  }
  const normalizedPreferred = normalizeTrackLanguage(preferred);
  if (!normalizedPreferred) {
    return false;
  }

  const candidates = [track.language, track.label, track.lang].filter(
    (value): value is string => typeof value === "string" && value.length > 0,
  );

  return candidates.some((candidate) => {
    const normalizedCandidate = normalizeTrackLanguage(candidate);
    if (!normalizedCandidate) {
      return false;
    }

    return (
      normalizedCandidate === normalizedPreferred ||
      normalizedCandidate.includes(normalizedPreferred) ||
      normalizedPreferred.includes(normalizedCandidate)
    );
  });
};

export const pickTrackIndexByLanguage = <T extends TrackLanguageFields>(
  tracks: readonly T[],
  preferred: string | null | undefined,
): number | null => {
  if (!preferred) {
    return null;
  }

  if (prefersEnglishRanking(preferred)) {
    let bestIndex: number | null = null;
    let bestScore = 0;
    for (const [index, track] of tracks.entries()) {
      const score = englishTrackScore(track);
      if (score > bestScore) {
        bestIndex = index;
        bestScore = score;
      }
    }
    return bestIndex;
  }

  const index = tracks.findIndex((track) =>
    trackMatchesLanguage(track, preferred),
  );
  return index >= 0 ? index : null;
};

export const isJapaneseAudioPreference = (
  preferredAudioLang?: string | null,
): boolean =>
  Boolean(
    preferredAudioLang &&
      (trackMatchesLanguage({ lang: preferredAudioLang }, "jpn") ||
        trackMatchesLanguage({ lang: preferredAudioLang }, "ja")),
  );
