import type { ScrapeAudioVersion } from "./types";

/**
 * Play the provider's chosen language when that file is listed.
 * VidRock, Bingr, and VidNest set that choice to English.
 * A missing choice still starts on English when the file exists.
 */
export const initialScrapeAudioLang = (
  versions: readonly { lang: string }[] | undefined,
  defaultAudioLang?: string,
): string => {
  if (
    defaultAudioLang &&
    (!versions?.length ||
      versions.some((version) => version.lang === defaultAudioLang))
  ) {
    return defaultAudioLang;
  }
  if (versions?.some((version) => version.lang === "en")) return "en";
  return versions?.[0]?.lang || "";
};

export const resolveScrapeAudioVariantUrl = (
  audioVersions: ScrapeAudioVersion[],
  audioLang: string,
  hardSubLang: string | "off",
): string | null => {
  const audio = audioVersions.find((version) => version.lang === audioLang);
  if (!audio) {
    return null;
  }

  if (hardSubLang === "off") {
    return audio.url;
  }

  return (
    audio.hardSubs?.find((track) => track.lang === hardSubLang)?.url ??
    audio.url
  );
};
