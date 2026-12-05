import {
  buildAnikinoAnimeUrl,
  buildHentainiAnimeUrl,
  buildVidnestAnimePaheUrl,
  buildVidnestAnimeUrl,
  buildVidnestContentUrl,
  buildVidsrcMirrorEpisodeUrl,
  buildVidsrcMirrorMovieUrl,
  buildVidsrcMirrorTvUrl,
  type EmbedUrlPrefs,
} from "@/lib/providers/embed-urls";

export interface VideoServer {
  id: string;
  name: string;
  baseUrl: string;
  getMovieUrl: (tmdbId: number) => string;
  getTvUrl: (tmdbId: number) => string;
  getEpisodeUrl: (tmdbId: number, season: number, episode: number) => string;
  getAnimeUrl?: (anilistId: number, episode: number) => string;
  getAnimePaheUrl?: (anilistId: number, episode: number) => string;
  getVidnestUrl?: (
    tmdbId: number,
    contentType: "movie" | "tv" | "anime" | "animepahe",
    season?: number,
    episode?: number,
    anilistId?: number,
  ) => string;
}

let embedPrefsGetter: () => EmbedUrlPrefs = () => ({
  vidsrcApi: "1",
  animePreference: "sub",
  animeTitleSlug: undefined,
});

export const setEmbedPrefsGetter = (getter: () => EmbedUrlPrefs) => {
  embedPrefsGetter = getter;
};

const prefs = () => embedPrefsGetter();

export const videoServers: VideoServer[] = [
  {
    id: "vidsrc",
    name: "VidSrc",
    baseUrl: "https://vsembed.ru",
    getMovieUrl: (tmdbId) => `https://vsembed.ru/embed/movie?tmdb=${tmdbId}`,
    getTvUrl: (tmdbId) => `https://vsembed.ru/embed/tv?tmdb=${tmdbId}`,
    getEpisodeUrl: (tmdbId, season, episode) =>
      `https://vsembed.ru/embed/tv?tmdb=${tmdbId}&season=${season}&episode=${episode}`,
  },
  {
    id: "vidsrc-mirror",
    name: "VidSrc Mirror",
    baseUrl: "https://vidsrc.wtf",
    getMovieUrl: (tmdbId) => buildVidsrcMirrorMovieUrl(tmdbId, prefs()),
    getTvUrl: (tmdbId) => buildVidsrcMirrorTvUrl(tmdbId, prefs()),
    getEpisodeUrl: (tmdbId, season, episode) =>
      buildVidsrcMirrorEpisodeUrl(tmdbId, season, episode, prefs()),
  },
  {
    id: "vidnest",
    name: "VidNest",
    baseUrl: "https://vidnest.fun",
    getMovieUrl: (tmdbId) => `https://vidnest.fun/movie/${tmdbId}`,
    getTvUrl: (tmdbId) => `https://vidnest.fun/tv/${tmdbId}`,
    getEpisodeUrl: (tmdbId, season, episode) =>
      `https://vidnest.fun/tv/${tmdbId}/${season}/${episode}`,
    getAnimeUrl: (anilistId, episode) =>
      buildVidnestAnimeUrl(anilistId, episode, prefs()),
    getAnimePaheUrl: (anilistId, episode) =>
      buildVidnestAnimePaheUrl(anilistId, episode, prefs()),
    getVidnestUrl: (tmdbId, contentType, season, episode, anilistId) =>
      buildVidnestContentUrl(
        tmdbId,
        contentType,
        prefs(),
        season,
        episode,
        anilistId,
      ),
  },
  {
    id: "vidfast",
    name: "VidFast",
    baseUrl: "https://vidfast.pro",
    getMovieUrl: (tmdbId) =>
      `https://vidfast.pro/movie/${tmdbId}?autoPlay=true`,
    getTvUrl: (tmdbId) => `https://vidfast.pro/tv/${tmdbId}`,
    getEpisodeUrl: (tmdbId, season, episode) =>
      `https://vidfast.pro/tv/${tmdbId}/${season}/${episode}?autoPlay=true&nextButton=true&autoNext=true`,
  },
  {
    id: "hentaini",
    name: "Hentaini",
    baseUrl: "https://hentaini.com",
    getMovieUrl: () => "",
    getTvUrl: () => "",
    getEpisodeUrl: () => "",
    getAnimeUrl: (anilistId, episode) =>
      buildHentainiAnimeUrl(anilistId, episode, prefs()),
  },
  {
    id: "anikino",
    name: "AniKino",
    baseUrl: "https://anikino.net",
    getMovieUrl: (tmdbId) => `https://anikino.net/embed/movie/${tmdbId}`,
    getTvUrl: (tmdbId) => `https://anikino.net/embed/tv/${tmdbId}/1/1`,
    getEpisodeUrl: (tmdbId, season, episode) =>
      `https://anikino.net/embed/tv/${tmdbId}/${season}/${episode}`,
    getAnimeUrl: (anilistId, episode) =>
      buildAnikinoAnimeUrl(anilistId, episode, prefs()),
  },
  {
    id: "2embed",
    name: "2Embed",
    baseUrl: "https://www.2embed.cc",
    getMovieUrl: (tmdbId) => `https://www.2embed.cc/embed/${tmdbId}`,
    getTvUrl: (tmdbId) => `https://www.2embed.cc/embedtvfull/${tmdbId}`,
    getEpisodeUrl: (tmdbId, season, episode) =>
      `https://www.2embed.cc/embedtv/${tmdbId}&s=${season}&e=${episode}`,
  },
  {
    id: "vidlink",
    name: "VidLink",
    baseUrl: "https://vidlink.pro",
    getMovieUrl: (tmdbId) => `https://vidlink.pro/movie/${tmdbId}`,
    getTvUrl: (tmdbId) => `https://vidlink.pro/tv/${tmdbId}/1/1`,
    getEpisodeUrl: (tmdbId, season, episode) =>
      `https://vidlink.pro/tv/${tmdbId}/${season}/${episode}`,
  },
  {
    id: "vidcore",
    name: "VidCore",
    baseUrl: "https://www.vidcore.org",
    getMovieUrl: (tmdbId) => `https://www.vidcore.org/embed/movie/${tmdbId}`,
    getTvUrl: (tmdbId) => `https://www.vidcore.org/embed/tv/${tmdbId}/1/1`,
    getEpisodeUrl: (tmdbId, season, episode) =>
      `https://www.vidcore.org/embed/tv/${tmdbId}/${season}/${episode}`,
  },
  {
    id: "vidlux",
    name: "VidLux",
    baseUrl: "https://vidlux.xyz",
    getMovieUrl: (tmdbId) => `https://vidlux.xyz/embed/movie/${tmdbId}`,
    getTvUrl: (tmdbId) => `https://vidlux.xyz/embed/tv/${tmdbId}/1/1`,
    getEpisodeUrl: (tmdbId, season, episode) =>
      `https://vidlux.xyz/embed/tv/${tmdbId}/${season}/${episode}`,
  },
];

export const resolveVideoServerById = (id: string): VideoServer | undefined =>
  videoServers.find((server) => server.id === id);
