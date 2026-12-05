/** Keep TMDB branding separate from the season's navigational identity. */
export function tvSeasonLabel(seasonNumber: number): string {
  return seasonNumber === 0 ? "Specials" : `Season ${seasonNumber}`;
}

export function tvSeasonSubtitle(
  seasonNumber: number,
  name: string | null | undefined,
  showTitle: string,
): string | null {
  const title = name?.trim();
  if (!title) return null;
  const normalize = (value: string) =>
    value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
  const normalized = normalize(title);
  if (normalized === normalize(tvSeasonLabel(seasonNumber))) return null;
  if (normalized === `season ${seasonNumber}`) return null;
  if (normalized === normalize(`${showTitle} ${seasonNumber}`)) return null;
  return title;
}
