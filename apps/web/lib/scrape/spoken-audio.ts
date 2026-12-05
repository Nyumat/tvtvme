import type { ScrapeAudioVersion } from "./types";

const SPOKEN_LANGUAGE_CODES: Record<string, string> = {
  en: "en",
  eng: "en",
  english: "en",
  hi: "hi",
  hin: "hi",
  hindi: "hi",
  es: "es",
  spa: "es",
  spanish: "es",
  fr: "fr",
  fre: "fr",
  fra: "fr",
  french: "fr",
  de: "de",
  ger: "de",
  deu: "de",
  german: "de",
  pt: "pt",
  por: "pt",
  portuguese: "pt",
  it: "it",
  ita: "it",
  italian: "it",
  ja: "ja",
  jp: "ja",
  jpn: "ja",
  japanese: "ja",
  ko: "ko",
  kor: "ko",
  korean: "ko",
  zh: "zh",
  zho: "zh",
  chi: "zh",
  chinese: "zh",
  ar: "ar",
  ara: "ar",
  arabic: "ar",
  ru: "ru",
  rus: "ru",
  russian: "ru",
  tr: "tr",
  tur: "tr",
  turkish: "tr",
  pl: "pl",
  pol: "pl",
  polish: "pl",
  nl: "nl",
  dut: "nl",
  nld: "nl",
  dutch: "nl",
  ta: "ta",
  tam: "ta",
  tamil: "ta",
  te: "te",
  tel: "te",
  telugu: "te",
  bn: "bn",
  ben: "bn",
  bengali: "bn",
  ml: "ml",
  mal: "ml",
  malayalam: "ml",
  mr: "mr",
  mar: "mr",
  marathi: "mr",
  ur: "ur",
  urd: "ur",
  urdu: "ur",
  th: "th",
  tha: "th",
  thai: "th",
  vi: "vi",
  vie: "vi",
  vietnamese: "vi",
  id: "id",
  ind: "id",
  indonesian: "id",
  ms: "ms",
  may: "ms",
  msa: "ms",
  malay: "ms",
  tl: "tl",
  fil: "tl",
  tagalog: "tl",
  filipino: "tl",
  uk: "uk",
  ukr: "uk",
  ukrainian: "uk",
};

const SPOKEN_LANGUAGE_NAME_MATCHES = Object.entries(SPOKEN_LANGUAGE_CODES).sort(
  (left, right) => right[0].length - left[0].length,
);

const SPOKEN_LANGUAGE_LABELS: Record<string, string> = {
  en: "English",
  hi: "Hindi",
  es: "Spanish",
  fr: "French",
  de: "German",
  pt: "Portuguese",
  it: "Italian",
  ja: "Japanese",
  ko: "Korean",
  zh: "Chinese",
  ar: "Arabic",
  ru: "Russian",
  tr: "Turkish",
  pl: "Polish",
  nl: "Dutch",
  ta: "Tamil",
  te: "Telugu",
  bn: "Bengali",
  ml: "Malayalam",
  mr: "Marathi",
  ur: "Urdu",
  th: "Thai",
  vi: "Vietnamese",
  id: "Indonesian",
  ms: "Malay",
  tl: "Filipino",
  uk: "Ukrainian",
};

/** Spoken language on a provider file. Quality strings and "auto" stay out. */
export const spokenLanguageCode = (
  language: string | null | undefined,
): string | null => {
  const trimmed = language?.trim().toLowerCase();
  if (!trimmed) return null;
  const head = trimmed.split(/[-_\s]/)[0] ?? trimmed;
  const exact = SPOKEN_LANGUAGE_CODES[trimmed] ?? SPOKEN_LANGUAGE_CODES[head];
  if (exact) return exact;

  for (const [name, code] of SPOKEN_LANGUAGE_NAME_MATCHES) {
    if (name.length < 4) continue;
    if (new RegExp(`(?:^|[^a-z])${name}(?:[^a-z]|$)`).test(trimmed)) {
      return code;
    }
  }

  return null;
};

export const spokenLanguageLabel = (language: string, code: string): string => {
  const trimmed = language.trim();
  if (trimmed.length > 3) return trimmed;
  return SPOKEN_LANGUAGE_LABELS[code] ?? trimmed;
};

export const hlsSpokenAudioLanguages = (body: string): string[] =>
  !body.includes("#EXT-X-MEDIA:")
    ? []
    : [
        ...new Set(
          body.split(/\r?\n/).flatMap((line) => {
            if (
              !line.startsWith("#EXT-X-MEDIA:") ||
              !/[:,]\s*TYPE=AUDIO(?:,|$)/i.test(line)
            )
              return [];
            const language = spokenLanguageCode(
              line.match(/[:,]\s*LANGUAGE="([^"]+)"/i)?.[1],
            );
            return language ? [language] : [];
          }),
        ),
      ];

export type SpokenAudioSource = {
  language?: string | null;
  original?: boolean;
  url: string;
  /** Higher wins when several files share a language. */
  rank?: number;
};

/**
 * One file per spoken language. English is listed first. A single language
 * returns nothing because the Audio menu has nothing to switch.
 */
export const pickSpokenAudioVersions = (
  sources: readonly SpokenAudioSource[],
  selected?: {
    language?: string | null;
    original?: boolean;
    url?: string | null;
  },
): ScrapeAudioVersion[] => {
  const languageKey = (source: {
    language?: string | null;
    original?: boolean;
  }) =>
    spokenLanguageCode(source.language) ??
    (source.original ? "original" : null);
  const best = new Map<string, ScrapeAudioVersion & { rank: number }>();

  for (const source of sources) {
    const lang = languageKey(source);
    const rawLabel = source.language?.trim();
    if (!lang || (!rawLabel && !source.original) || !source.url) continue;

    const candidate = {
      lang,
      label: rawLabel ? spokenLanguageLabel(rawLabel, lang) : "Original",
      url: source.url,
      rank: source.rank ?? 0,
      ...(source.original && lang !== "original" ? { original: true } : {}),
    };
    const current = best.get(lang);
    if (!current || candidate.rank > current.rank) {
      best.set(lang, candidate);
    }
  }

  const selectedLang = selected && languageKey(selected);
  const selectedEntry = selectedLang ? best.get(selectedLang) : undefined;
  if (selectedEntry && selected?.url) {
    selectedEntry.url = selected.url;
  }

  if (best.size < 2) return [];

  return [...best.entries()]
    .map(([, { rank: _rank, ...version }]) => version)
    .sort((left, right) =>
      compareSpokenAudioMenu(left.lang, left.label, right.lang, right.label),
    );
};

/**
 * English stays first. Hindi stays last so a Hindi-first mux is not the
 * option people land on. Everything else is alphabetical.
 */
export const spokenAudioMenuRank = (
  lang: string | null | undefined,
): number => {
  const code = spokenLanguageCode(lang);
  if (code === "en") return 0;
  if (code === "hi") return 2;
  return 1;
};

export const compareSpokenAudioMenu = (
  leftLang: string | null | undefined,
  leftLabel: string,
  rightLang: string | null | undefined,
  rightLabel: string,
): number => {
  const rank = spokenAudioMenuRank(leftLang) - spokenAudioMenuRank(rightLang);
  if (rank !== 0) return rank;
  return leftLabel.localeCompare(rightLabel, "en");
};

export const orderSpokenAudioMenu = <T extends { lang: string; label: string }>(
  items: readonly T[],
): T[] =>
  [...items].sort((left, right) =>
    compareSpokenAudioMenu(left.lang, left.label, right.lang, right.label),
  );

/** Play English when that file exists. Otherwise keep the probed language. */
export const defaultSpokenAudioLang = (
  versions: readonly { lang: string }[],
  fallback?: string | null,
): string | undefined => {
  if (versions.some((version) => version.lang === "en")) return "en";
  return spokenLanguageCode(fallback) ?? versions[0]?.lang;
};

/** Probe English files before other dubbed files when more than one language exists. */
export const orderSpokenAudioFirst = <T extends { language?: string | null }>(
  items: readonly T[],
): T[] => {
  const codes = new Set(
    items
      .map((item) => spokenLanguageCode(item.language))
      .filter((code): code is string => Boolean(code)),
  );
  if (codes.size < 2 || !codes.has("en")) return [...items];

  const english: T[] = [];
  const rest: T[] = [];
  for (const item of items) {
    if (spokenLanguageCode(item.language) === "en") english.push(item);
    else rest.push(item);
  }
  return [...english, ...rest];
};
