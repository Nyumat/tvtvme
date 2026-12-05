const TS_AUDIO_LABELS: Record<string, string> = {
  en: "English",
  eng: "English",
  hi: "Hindi",
  hin: "Hindi",
  tam: "Tamil",
  tel: "Telugu",
};

export const tsAudioTrackIsEnglish = (
  lang: string | null | undefined,
): boolean => {
  const code = lang?.trim().toLowerCase() ?? "";
  if (!code) return false;
  return code === "en" || code === "eng" || code.startsWith("en-");
};

export const tsAudioTrackLabel = (lang: string | null | undefined): string => {
  const trimmed = lang?.trim() ?? "";
  if (!trimmed || trimmed.toLowerCase() === "und") return "Audio";
  return TS_AUDIO_LABELS[trimmed.toLowerCase()] ?? trimmed;
};
