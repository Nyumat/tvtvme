export const isPlaceholderEpisodeName = (name: string): boolean => {
  const trimmed = name.trim();
  if (!trimmed) return true;
  return /^(episode|ep)\.?\s*\d+(\.\d+)?$/i.test(trimmed);
};

const normalizeEpisodeTitle = (value: string): string =>
  value
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");

export const titlesReferToSameEpisode = (
  left: string,
  right: string,
): boolean => {
  const normalizedLeft = normalizeEpisodeTitle(left);
  const normalizedRight = normalizeEpisodeTitle(right);
  if (!normalizedLeft || !normalizedRight) return false;
  if (normalizedLeft === normalizedRight) return true;

  const [shorter, longer] =
    normalizedLeft.length <= normalizedRight.length
      ? [normalizedLeft, normalizedRight]
      : [normalizedRight, normalizedLeft];
  if (shorter.length >= 8 && longer.includes(shorter)) return true;

  const leftWords = normalizedLeft.split(" ");
  const rightWords = normalizedRight.split(" ");
  return (
    leftWords.length >= 2 &&
    rightWords.length >= 2 &&
    leftWords[0] === rightWords[0] &&
    leftWords[1] === rightWords[1]
  );
};

/** Kitsu can name a different special than the overview we already have. */
export const shouldPreferKitsuEpisodeTitle = (
  episodeName: string,
  kitsuTitle: string,
): boolean => {
  const title = kitsuTitle.trim();
  if (!title || isPlaceholderEpisodeName(title)) return false;
  if (isPlaceholderEpisodeName(episodeName)) return true;
  return titlesReferToSameEpisode(episodeName, title);
};

export const resolveEpisodeThumbnailUrl = (input: {
  stillPath: string | null | undefined;
  kitsuUrl?: string | null;
  fallbackPosterPath?: string | null;
  fallbackBackdropPath?: string | null;
  tmdbImageUrl: (path: string, size: string) => string;
}): string | null => {
  const stillPath = input.stillPath?.trim() || null;
  const posterPath = input.fallbackPosterPath?.trim() || null;
  const backdropPath = input.fallbackBackdropPath?.trim() || null;
  const stillIsSeriesArt =
    Boolean(stillPath) &&
    (stillPath === posterPath || stillPath === backdropPath);

  if (stillPath && !stillIsSeriesArt) {
    return input.tmdbImageUrl(stillPath, "w300");
  }

  if (input.kitsuUrl) {
    return input.kitsuUrl;
  }

  if (posterPath) {
    return input.tmdbImageUrl(posterPath, "w342");
  }

  return null;
};
