import { match } from "ts-pattern";

export const EMBED_ACCENT_COLOR = "9146ff";

export type VidsrcApi = "1" | "2" | "3" | "4";

export const VIDSRC_MIRROR_APIS: {
  value: VidsrcApi;
  label: string;
  description: string;
}[] = [
  { value: "1", label: "Multi Server", description: "API 1" },
  { value: "2", label: "Multi Language", description: "API 2" },
  { value: "3", label: "Multi Embeds", description: "API 3" },
  { value: "4", label: "Premium", description: "API 4" },
];

export type EmbedUrlPrefs = {
  vidsrcApi: VidsrcApi;
  animePreference: "sub" | "dub";
  /** Slugified romaji title for adult anime embed hosts (e.g. Hentaini). */
  animeTitleSlug?: string;
};

/** Explicit AniList → Hentaini slug overrides when title slugify diverges from catalog. */
export const HENTAINI_ANILIST_SLUGS: Readonly<Record<number, string>> = {
  186827: "fuuki-iin-to-fuuzoku-katsudou",
};

export const resolveHentainiAnimeSlug = (
  anilistId: number,
  prefs: EmbedUrlPrefs,
): string | null => {
  const explicit = HENTAINI_ANILIST_SLUGS[anilistId]?.trim();
  if (explicit) {
    return explicit;
  }

  const fromTitle = prefs.animeTitleSlug?.trim();
  return fromTitle || null;
};

export const buildHentainiAnimeUrl = (
  anilistId: number,
  episode: number,
  prefs: EmbedUrlPrefs,
): string => {
  const slug = resolveHentainiAnimeSlug(anilistId, prefs);
  if (!slug) {
    return "";
  }

  return `https://hentaini.com/h/${slug}/${episode}`;
};

export const buildVidsrcMirrorMovieUrl = (
  tmdbId: number,
  prefs: EmbedUrlPrefs,
): string =>
  `https://vidsrc.wtf/${prefs.vidsrcApi}/movie/${tmdbId}?color=${EMBED_ACCENT_COLOR}`;

export const buildVidsrcMirrorTvUrl = (
  tmdbId: number,
  prefs: EmbedUrlPrefs,
): string =>
  `https://vidsrc.wtf/${prefs.vidsrcApi}/tv/${tmdbId}/1/1?color=${EMBED_ACCENT_COLOR}`;

export const buildVidsrcMirrorEpisodeUrl = (
  tmdbId: number,
  season: number,
  episode: number,
  prefs: EmbedUrlPrefs,
): string =>
  `https://vidsrc.wtf/${prefs.vidsrcApi}/tv/${tmdbId}/${season}/${episode}?color=${EMBED_ACCENT_COLOR}`;

export const buildAnikinoAnimeUrl = (
  anilistId: number,
  episode: number,
  prefs: EmbedUrlPrefs,
): string => {
  const audio = prefs.animePreference === "dub" ? "dub" : "sub";
  return `https://anikino.net/embed/anime/anilist-${anilistId}/${episode}?audio=${audio}`;
};

export const buildVidnestAnimeUrl = (
  anilistId: number,
  episode: number,
  prefs: EmbedUrlPrefs,
): string =>
  `https://vidnest.fun/anime/${anilistId}/${episode}/${prefs.animePreference}`;

export const buildVidnestAnimePaheUrl = (
  anilistId: number,
  episode: number,
  prefs: EmbedUrlPrefs,
): string =>
  `https://vidnest.fun/animepahe/${anilistId}/${episode}/${prefs.animePreference}`;

export const buildVidnestContentUrl = (
  tmdbId: number,
  contentType: "movie" | "tv" | "anime" | "animepahe",
  prefs: EmbedUrlPrefs,
  season?: number,
  episode?: number,
  anilistId?: number,
): string =>
  match(contentType)
    .with("movie", () => `https://vidnest.fun/movie/${tmdbId}`)
    .with("tv", () =>
      season && episode
        ? `https://vidnest.fun/tv/${tmdbId}/${season}/${episode}`
        : `https://vidnest.fun/tv/${tmdbId}`,
    )
    .with("anime", () =>
      anilistId && episode
        ? buildVidnestAnimeUrl(anilistId, episode, prefs)
        : "",
    )
    .with("animepahe", () =>
      anilistId && episode
        ? buildVidnestAnimePaheUrl(anilistId, episode, prefs)
        : "",
    )
    .exhaustive();
