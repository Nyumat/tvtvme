const HLS_MPS_ID = /\/hls_mps\/([0-9a-f]{40})\//i;

/** Lowercase 40-hex `/hls_mps/<id>/` segment, or null. */
export const vidrockHlsMpsId = (url: string): string | null => {
  const id = url.match(HLS_MPS_ID)?.[1];
  return id ? id.toLowerCase() : null;
};

/**
 * One row per `/hls_mps/<id>/` timeline. Host, rendition, `index_N`, and
 * the signed query are not identity. One timeline is not an audio menu.
 */
export const collapseVidrockSameAssetVersions = <
  T extends { lang: string; url: string },
>(
  versions: readonly T[],
): T[] => {
  const groups = new Map<string, { first: T; english: T | null }>();

  for (const version of versions) {
    const key = vidrockHlsMpsId(version.url) ?? version.url;
    const group = groups.get(key);
    if (!group) {
      groups.set(key, {
        first: version,
        english: version.lang === "en" ? version : null,
      });
      continue;
    }
    if (!group.english && version.lang === "en") {
      group.english = version;
    }
  }

  if (groups.size < 2) return [];

  return [...groups.values()].map((group) => group.english ?? group.first);
};
